import PencilKit
import SwiftUI
import UIKit
import WebKit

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
        frozen = image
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
            Task { @MainActor in if model.hasDrawing != drawn { model.hasDrawing = drawn } }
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
            Button("Fechar", role: .destructive) { bridge.closePreview() }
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

    private func reset() {
        model.unfreeze()
        note = ""
        message = nil
        sent = false
        if opened?.url != request.url { openRequested() } else { opened = request }
    }

    private func openRequested() {
        opened = request
        model.open(request.url, serverBaseURL: serverBaseURL)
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
        let info = ["session": current.session, "note": note, "mode": mode,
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
