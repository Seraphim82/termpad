import CryptoKit
import PencilKit
import SwiftUI
import UIKit
import WebKit

/// Marcação ainda não enviada, guardada no iPad: volta se o app fechar ou a bateria acabar. Uma por site.
struct MarkDraft: Codable {
    var id: String
    var note: String
    var page: URL?
    var scale: Double

    static func newID() -> String { String(format: "%08x", UInt32.random(in: .min ... .max)) }

    private static func folder(_ server: String, _ url: URL) -> URL? {
        let site = "\(server)|\(url.scheme ?? "")://\(url.host ?? ""):\(url.port ?? 0)"
        let name = SHA256.hash(data: Data(site.utf8)).prefix(12).map { String(format: "%02x", $0) }.joined()
        return try? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
            .appendingPathComponent("marcacoes", isDirectory: true).appendingPathComponent(name, isDirectory: true)
    }

    /// A foto só é gravada uma vez por marcação; a ficha vai por último e diz de qual foto e desenho ela é.
    func save(image: UIImage, drawing: PKDrawing, server: String, url: URL) {
        guard var dir = Self.folder(server, url) else { return }
        let options: Data.WritingOptions = [.atomic, .completeFileProtectionUntilFirstUserAuthentication]
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try dir.setResourceValues(values)
            let photo = dir.appendingPathComponent("\(id).jpg")
            if !FileManager.default.fileExists(atPath: photo.path) { try image.jpegData(compressionQuality: 0.95)?.write(to: photo, options: options) }
            try drawing.dataRepresentation().write(to: dir.appendingPathComponent("\(id).traco"), options: options)
            try JSONEncoder().encode(self).write(to: dir.appendingPathComponent("ficha.json"), options: options)
        } catch {
            print("[termpad] rascunho da marcação não foi salvo: \(error.localizedDescription)")
        }
    }

    static func load(server: String, url: URL) -> (draft: MarkDraft, image: UIImage, drawing: PKDrawing)? {
        guard let dir = folder(server, url),
              let data = try? Data(contentsOf: dir.appendingPathComponent("ficha.json")),
              let draft = try? JSONDecoder().decode(MarkDraft.self, from: data),
              draft.id.range(of: "^[0-9a-f]{8}$", options: .regularExpression) != nil,
              let photo = try? Data(contentsOf: dir.appendingPathComponent("\(draft.id).jpg")),
              let image = UIImage(data: photo, scale: draft.scale),
              let ink = try? Data(contentsOf: dir.appendingPathComponent("\(draft.id).traco")),
              let drawing = try? PKDrawing(data: ink) else { return nil }
        return (draft, image, drawing)
    }

    static func remove(server: String, url: URL) {
        if let dir = folder(server, url) { try? FileManager.default.removeItem(at: dir) }
    }
}

/// Site em teste dentro do app (3.1). Usa um navegador à parte: sem a ponte, a chave ou os dados do TermPad.
@MainActor
final class PreviewModel: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate {
    @Published var loading = false
    @Published var failure: String?
    @Published var canGoBack = false
    @Published var frozen: UIImage?
    /// Endereço no instante da foto: o site continua rodando por baixo e pode mudar de página.
    private(set) var frozenURL: URL?
    @Published var hasDrawing = false
    /// Muda a cada traço, para salvar o rascunho.
    @Published var strokes = 0
    /// O mesmo código no iPad e no computador: reenviar não cria outra marcação.
    private(set) var markID = MarkDraft.newID()
    @Published private(set) var freezing = false
    let webView: WKWebView
    let canvas = PKCanvasView()
    private var serverBaseURL = ""
    /// Fixo: a pessoa não precisa entrar de novo no site em teste a cada abertura.
    private static let storeID = UUID(uuidString: "7D3C1B52-6E0F-4F0B-9C55-31A0A7E0D310")!

    override init() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = WKWebsiteDataStore(forIdentifier: Self.storeID)
        config.allowsInlineMediaPlayback = true
        webView = WKWebView(frame: .zero, configuration: config)
        super.init()
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        canvas.backgroundColor = .clear
        canvas.isOpaque = false
        canvas.drawingPolicy = .anyInput
        canvas.isScrollEnabled = false
        // No modo escuro o PencilKit inverteria a cor do traço.
        canvas.overrideUserInterfaceStyle = .light
        canvas.tool = PKInkingTool(.pen, color: .systemRed, width: 6)
    }

    func open(_ url: URL, serverBaseURL: String) {
        self.serverBaseURL = serverBaseURL
        failure = nil
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.timeoutInterval = 15
        webView.load(request)
    }

    func reload() {
        failure = nil
        if webView.url == nil { return }
        webView.reloadFromOrigin()
    }

    /// Congela o que está na tela.
    func freeze() async {
        // Dois toques seguidos: a segunda foto apagaria os traços feitos na primeira.
        guard !freezing, frozen == nil else { return }
        freezing = true
        defer { freezing = false }
        let address = webView.url
        guard let image = try? await webView.takeSnapshot(configuration: nil), image.size.width > 0 else {
            failure = "Não deu para fotografar esta página. Recarregue e tente de novo."
            return
        }
        canvas.drawing = PKDrawing()
        hasDrawing = false
        frozenURL = address
        markID = MarkDraft.newID()
        frozen = image
    }

    func restore(_ saved: (draft: MarkDraft, image: UIImage, drawing: PKDrawing)) {
        markID = saved.draft.id
        canvas.drawing = saved.drawing
        hasDrawing = !saved.drawing.strokes.isEmpty
        frozenURL = saved.draft.page
        frozen = saved.image
    }

    /// Só o último traço: o "desfazer" do sistema também mexeria no texto da anotação.
    func undoStroke() {
        guard !canvas.drawing.strokes.isEmpty else { return }
        canvas.drawing.strokes.removeLast()
    }

    func unfreeze() {
        frozen = nil
        frozenURL = nil
        canvas.drawing = PKDrawing()
        hasDrawing = false
    }

    /// Página e traços numa imagem só, do tamanho da tela.
    func markedJPEG() -> Data? {
        guard let frozen else { return nil }
        let rect = CGRect(origin: .zero, size: frozen.size)
        let format = UIGraphicsImageRendererFormat()
        format.scale = min(frozen.scale, 2)
        var ink = UIImage()
        UITraitCollection(userInterfaceStyle: .light).performAsCurrent {
            ink = canvas.drawing.image(from: rect, scale: format.scale)
        }
        return UIGraphicsImageRenderer(size: frozen.size, format: format).jpegData(withCompressionQuality: 0.85) { _ in
            frozen.draw(in: rect)
            ink.draw(in: rect)
        }
    }

    // MARK: navegação

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        // Partes internas da página (iframes) seguem as regras do próprio site.
        if let frame = action.targetFrame, !frame.isMainFrame { return decisionHandler(.allow) }
        if url.absoluteString == "about:blank" || ConnectionConfig.canPreview(url, serverBaseURL: serverBaseURL) { return decisionHandler(.allow) }
        if action.navigationType == .linkActivated, url.scheme == "https" || url.scheme == "http" { UIApplication.shared.open(url) }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction,
                 windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, ConnectionConfig.canPreview(url, serverBaseURL: serverBaseURL) { webView.load(action.request) }
        else if action.navigationType == .linkActivated, let url = action.request.url, url.scheme == "https" || url.scheme == "http" { UIApplication.shared.open(url) }
        return nil
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        loading = true
        failure = nil
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        loading = false
        canGoBack = webView.canGoBack
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { report(error) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { report(error) }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        loading = false
        failure = "O iPad encerrou esta página por falta de memória. Toque em recarregar."
    }

    private func report(_ error: Error) {
        loading = false
        let e = error as NSError
        if e.domain == NSURLErrorDomain && e.code == NSURLErrorCancelled { return }
        if e.domain == "WebKitErrorDomain" && e.code == 102 { return } // navegação que nós mesmos recusamos
        failure = "Não deu para abrir o site: \(error.localizedDescription)"
    }

    // MARK: alert() e confirm() do site em teste

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        ask(message, cancel: false) { _ in completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        ask(message, cancel: true, then: completionHandler)
    }

    private func ask(_ message: String, cancel: Bool, then: @escaping (Bool) -> Void) {
        guard var top = webView.window?.rootViewController else { return then(false) }
        while let shown = top.presentedViewController, !shown.isBeingDismissed { top = shown }
        // Só um aviso por vez: um site não pode empilhar janelas.
        guard !(top is UIAlertController) else { return then(false) }
        let alert = UIAlertController(title: "O site diz", message: String(message.prefix(1_000)), preferredStyle: .alert)
        if cancel { alert.addAction(UIAlertAction(title: "Cancelar", style: .cancel) { _ in then(false) }) }
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in then(true) })
        top.present(alert, animated: true)
    }
}

private struct SiteView: UIViewRepresentable {
    let webView: WKWebView
    func makeUIView(context: Context) -> WKWebView { webView }
    func updateUIView(_ view: WKWebView, context: Context) {}
}

private struct InkView: UIViewRepresentable {
    @ObservedObject var model: PreviewModel

    func makeCoordinator() -> Coordinator { Coordinator(model) }
    func makeUIView(context: Context) -> PKCanvasView {
        model.canvas.delegate = context.coordinator
        return model.canvas
    }
    func updateUIView(_ view: PKCanvasView, context: Context) {}

    @MainActor
    final class Coordinator: NSObject, PKCanvasViewDelegate {
        let model: PreviewModel
        init(_ model: PreviewModel) { self.model = model }
        func canvasViewDrawingDidChange(_ canvas: PKCanvasView) {
            let model = model
            let drawn = !canvas.drawing.strokes.isEmpty
            Task { @MainActor in
                if model.hasDrawing != drawn { model.hasDrawing = drawn }
                model.strokes += 1
            }
        }
    }
}

struct PreviewView: View {
    let request: PreviewRequest
    let serverBaseURL: String
    @ObservedObject var bridge: TerminalBridge
    @StateObject private var model = PreviewModel()
    @State private var note = ""
    @State private var sending = false
    @State private var sent = false
    @State private var message: String?
    @State private var confirmClose = false
    /// A IA recebeu um pedido: ao voltar do terminal, o site é recarregado para mostrar como ficou.
    @State private var stale = false
    /// Site e aba da marcação atual. Diferente do pedido: há uma marcação não enviada segurando a troca.
    @State private var opened: PreviewRequest?
    @FocusState private var writing: Bool
    @Environment(\.scenePhase) private var phase

    private var current: PreviewRequest { opened ?? request }
    private var hasWork: Bool { model.frozen != nil && (model.hasDrawing || !note.isEmpty) && !sent }

    var body: some View {
        VStack(spacing: 0) {
            topBar
            if let failure = model.failure {
                Text(failure).font(.footnote).foregroundStyle(.orange).padding(8).frame(maxWidth: .infinity)
            }
            ZStack {
                SiteView(webView: model.webView)
                    .allowsHitTesting(model.frozen == nil)
                    .accessibilityHidden(model.frozen != nil)
                if let image = model.frozen { marking(image) }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            if model.frozen != nil { sendBar }
        }
        .background(Color(white: 0.08).ignoresSafeArea())
        .onAppear { if opened == nil { openRequested() } }
        .onChange(of: request) { _, _ in
            if hasWork { message = "Você ainda não enviou esta marcação. Envie, ou toque em Voltar ao site para descartar e abrir o que você pediu agora." }
            else { reset() }
        }
        .onChange(of: hasWork) { _, pending in bridge.markPending = pending }
        .onChange(of: hasWork) { _, pending in
            if !pending, model.frozen != nil { MarkDraft.remove(server: serverBaseURL, url: current.url) } // enviada, ou apagada pela pessoa
        }
        .task(id: "\(model.strokes)|\(note)") {
            try? await Task.sleep(nanoseconds: 500_000_000)
            if !Task.isCancelled { saveDraft() }
        }
        .onChange(of: phase) { _, now in if now != .active { saveDraft() } }
        .onChange(of: bridge.previewShown) { _, shown in
            if !shown { writing = false }
            else if stale, !hasWork {
                stale = false
                let same = opened?.url == request.url
                reset()
                if same { model.reload() } // endereço novo já é aberto do zero por reset()
            }
        }
        .confirmationDialog("Fechar e perder a marcação?", isPresented: $confirmClose, titleVisibility: .visible) {
            Button("Fechar", role: .destructive) {
                MarkDraft.remove(server: serverBaseURL, url: current.url)
                bridge.closePreview()
            }
            Button("Continuar marcando", role: .cancel) {}
        }
    }

    private var address: String {
        let url = current.url
        return (url.host ?? "") + (url.port.map { ":\($0)" } ?? "")
    }

    private var topBar: some View {
        HStack(spacing: 14) {
            Button { bridge.hidePreview() } label: { Label("Terminal", systemImage: "chevron.left") }
                .accessibilityHint("Volta ao terminal e guarda a marcação")
            if model.frozen == nil {
                Button { model.webView.goBack() } label: { Image(systemName: "arrow.uturn.backward") }
                    .disabled(!model.canGoBack).accessibilityLabel("Página anterior")
                Button { model.webView.url == nil ? openRequested() : model.reload() } label: { Image(systemName: "arrow.clockwise") }
                    .accessibilityLabel("Recarregar site")
            }
            Text(address)
                .font(.footnote.monospaced()).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle)
                .frame(maxWidth: .infinity)
            if model.loading { ProgressView() }
            if model.frozen == nil {
                Button { Task { await model.freeze() } } label: { Label("Marcar", systemImage: "pencil.tip.crop.circle") }
                    .buttonStyle(.borderedProminent).disabled(model.loading || model.freezing || model.webView.url == nil)
            } else {
                Button { model.undoStroke() } label: { Image(systemName: "arrow.uturn.left") }
                    .disabled(!model.hasDrawing).accessibilityLabel("Desfazer traço")
                Button { model.canvas.drawing = PKDrawing() } label: { Image(systemName: "trash") }
                    .disabled(!model.hasDrawing).accessibilityLabel("Limpar traços")
                Button("Voltar ao site") { reset() }
            }
            Button { hasWork ? (confirmClose = true) : bridge.closePreview() } label: { Image(systemName: "xmark") }
                .accessibilityLabel("Fechar site")
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
        .padding(.leading, bridge.windowControls)
        .disabled(sending)
    }

    /// O desenho usa sempre o tamanho original da foto; girar o iPad ou abrir o teclado só muda a escala.
    private func marking(_ image: UIImage) -> some View {
        GeometryReader { area in
            let scale = min(area.size.width / image.size.width, area.size.height / image.size.height)
            ZStack {
                Image(uiImage: image).resizable()
                InkView(model: model).allowsHitTesting(!sending)
            }
            .frame(width: image.size.width, height: image.size.height)
            .scaleEffect(scale)
            .position(x: area.size.width / 2, y: area.size.height / 2)
        }
        .background(Color.black)
        .clipped()
        .accessibilityLabel("Tela congelada. Desenhe para marcar.")
    }

    private var sendBar: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let message {
                Text(message).font(.callout).foregroundStyle(sent ? .green : .orange)
            }
            if sent {
                HStack {
                    Button("Ver no terminal") { reset(); bridge.hidePreview() }.buttonStyle(.borderedProminent)
                    Button("Continuar no site") { reset() }.buttonStyle(.bordered)
                }
            } else {
                HStack(alignment: .bottom, spacing: 10) {
                    TextField("O que você quer mudar aqui?", text: $note, axis: .vertical)
                        .lineLimit(1...4).textFieldStyle(.roundedBorder).focused($writing)
                    if sending { ProgressView() }
                    Button("Revisar") { send("review") }.buttonStyle(.bordered)
                        .accessibilityHint("A IA só dá a opinião dela")
                    Button("Enviar") { send("fix") }.buttonStyle(.borderedProminent)
                        .accessibilityHint("A IA começa a corrigir")
                }
                .disabled(sending)
                HStack {
                    Text("Vai para a IA da aba “\(current.target)”.").font(.caption).foregroundStyle(.secondary)
                    if request.session != current.session {
                        Button("Mandar para “\(request.target)”") {
                            opened = PreviewRequest(url: current.url, session: request.session, target: request.target)
                        }
                        .font(.caption).disabled(sending)
                    }
                }
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func saveDraft() {
        guard hasWork, let image = model.frozen else { return }
        MarkDraft(id: model.markID, note: note, page: model.frozenURL, scale: image.scale)
            .save(image: image, drawing: model.canvas.drawing, server: serverBaseURL, url: current.url)
    }

    private func reset() {
        MarkDraft.remove(server: serverBaseURL, url: current.url)
        model.unfreeze()
        note = ""
        message = nil
        sent = false
        if opened?.url != request.url { openRequested() } else { opened = request }
    }

    private func openRequested() {
        opened = request
        model.open(request.url, serverBaseURL: serverBaseURL)
        guard model.frozen == nil, let saved = MarkDraft.load(server: serverBaseURL, url: request.url) else { return }
        model.restore(saved)
        note = saved.draft.note
        sent = false
        message = "Esta marcação estava guardada e ainda não foi enviada."
    }

    private func send(_ mode: String) {
        guard model.hasDrawing || !note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            message = "Desenhe ou escreva alguma coisa antes de enviar."
            return
        }
        guard note.utf16.count <= 4_000 else {
            message = "A anotação passou de 4.000 letras."
            return
        }
        guard let jpeg = model.markedJPEG(), let size = model.frozen?.size else { return }
        writing = false
        sending = true
        message = nil
        saveDraft()
        let info = ["session": current.session, "id": model.markID, "note": note, "mode": mode,
                    "page": (model.frozenURL ?? current.url).absoluteString, "screen": "\(Int(size.width))x\(Int(size.height))"]
        Task {
            let result = await bridge.sendMark(jpeg, info: info)
            sending = false
            sent = result.ok
            if result.ok { stale = true }
            message = result.message
        }
    }
}
