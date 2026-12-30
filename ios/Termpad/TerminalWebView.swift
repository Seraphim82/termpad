import Combine
import SwiftUI
import UIKit
import WebKit

/// Ponte de comandos nativos (Magic Keyboard) → `window.termpadBridge` no cliente web.
@MainActor
final class TerminalBridge: ObservableObject {
    weak var webView: WKWebView?
    var currentURL: URL?
    var onOpenSettings: (() -> Void)?
    /// Pede ao Mac para reinstalar o app (menu Ajuda e pop-up de vencimento).
    var onRedeploy: (() -> Void)?
    @Published var isLoading: Bool = false
    @Published var loadError: String? = nil
    /// Versão informada pelo Mac conectado (GET /api/version); nil até a primeira resposta.
    @Published var serverVersion: String? = nil
    /// Item 8b: a página aceitou um token novo (já validado na origem); o app confere no Mac e
    /// atualiza o Keychain. Nunca registrar o token em log.
    var onPageToken: ((String) -> Void)?
    /// Endereço que a página já está usando (token adotado dela): trocar para ele não recarrega.
    var adoptedURL: URL?
    var onSwitchSystem: ((SwitchSystem) -> Void)?
    var onSystemRequest: ((SystemSwitchRequest) -> Void)?
    var onDisplayed: ((URL?) -> Void)?
    var displayedURL: URL?
    var switchStates: [String: SwitchState] = [:]
    var switching = false
    /// Página que está na tela. As outras seguem vivas, mas fora da janela.
    var isFront = false
    /// Encerrada pelo iPadOS enquanto estava escondida: recarrega quando for mostrada.
    var needsRevival = false
    /// Site aberto por cima do terminal (3.1). Escondido, continua vivo com a marcação.
    @Published private(set) var preview: PreviewRequest?
    @Published private(set) var previewShown = false
    /// Marcação feita e ainda não enviada: fechar esta página pede confirmação.
    var markPending = false

    func openPreview(_ request: PreviewRequest) {
        preview = request
        previewShown = true
        webView?.endEditing(true)
    }

    func hidePreview() {
        previewShown = false
        focus()
    }

    func closePreview() {
        preview = nil
        markPending = false
        hidePreview()
    }

    /// Entrega a imagem marcada à página, que envia ao computador. A resposta diz se deu certo e o que mostrar.
    func sendMark(_ jpeg: Data, info: [String: String]) async -> (ok: Bool, message: String) {
        let lost = (false, "O terminal não está conectado. A marcação continua aqui; tente de novo.")
        guard !switching, !isLoading, let webView else { return lost }
        let result = try? await webView.callAsyncJavaScript(
            "return await window.termpadBridge.sendMark(image, info)",
            arguments: ["image": jpeg.base64EncodedString(), "info": info], in: nil, contentWorld: .page)
        guard let dict = result as? [String: Any], let ok = dict["ok"] as? Bool, let message = dict["message"] as? String else { return lost }
        return (ok, message)
    }

    /// Recomeça a página do zero (encerrada ou que não carregou), com endereço novo para não virar troca de âncora.
    func revive() {
        guard let url = currentURL else { return }
        needsRevival = false
        loadError = nil
        displayedURL = nil
        isLoading = true
        onDisplayed?(nil)
        var request = URLRequest(url: ConnectionConfig.forcedReloadURL(url, nonce: UUID().uuidString),
                                 cachePolicy: .reloadIgnoringLocalCacheData)
        request.timeoutInterval = 10
        webView?.load(request)
    }

    func publishSystems() {
        guard !isLoading, !switching, displayedURL != nil, displayedURL == currentURL, let data = try? JSONEncoder().encode(switchStates),
              let json = String(data: data, encoding: .utf8) else { return }
        webView?.evaluateJavaScript("window.termpadSystems?.update(\(json))", completionHandler: nil)
        publishWindowControls()
    }

    /// Espaço que os controles de janela do iPadOS (•••) ocupam à esquerda, em pontos. Em tela cheia é zero.
    var windowControls: CGFloat = 0 {
        didSet { if windowControls != oldValue { publishWindowControls() } }
    }

    private func publishWindowControls() {
        guard !isLoading, displayedURL != nil else { return }
        webView?.evaluateJavaScript("document.documentElement.style.setProperty('--window-controls', '\(Int(windowControls.rounded(.up)))px')", completionHandler: nil)
    }

    /// Congela os envios na página antes de decidir, sem transferir seu conteúdo.
    func prepareSystemSwitch(confirmed: Bool = false) async -> Bool? {
        switching = true
        webView?.isUserInteractionEnabled = false
        guard let webView else { return nil }
        let result = try? await webView.evaluateJavaScript("window.termpadBridge?.prepareSystemSwitch?.(\(confirmed ? "true" : "false"))")
        return result as? Bool
    }

    func cancelPreparedSwitch() {
        switching = false
        webView?.isUserInteractionEnabled = true
        webView?.evaluateJavaScript("window.termpadBridge?.cancelSystemSwitch?.()", completionHandler: nil)
    }

    /// Atualiza a identidade após token adotado sem recarregar o documento já visível.
    func adoptDisplay(_ url: URL) {
        currentURL = url
        if displayedURL != nil {
            displayedURL = url
            Task { @MainActor in onDisplayed?(url) }
        }
    }

    func newTab() { eval("window.termpadBridge?.newTab()") }
    func closeTab() { eval("window.termpadBridge?.closeTab()") }
    func prevTab() { eval("window.termpadBridge?.prevTab()") }
    func nextTab() { eval("window.termpadBridge?.nextTab()") }
    func gotoTab(_ index: Int) { eval("window.termpadBridge?.gotoTab(\(index))") }
    func clear() { eval("window.termpadBridge?.clear()") }
    func zoomIn() { eval("window.termpadBridge?.zoomIn()") }
    func zoomOut() { eval("window.termpadBridge?.zoomOut()") }
    func zoomReset() { eval("window.termpadBridge?.zoomReset()") }
    func cycleTheme() { eval("window.termpadBridge?.cycleTheme()") }
    func find() { eval("window.termpadBridge?.find()") }
    func toggleSplit() { eval("window.termpadBridge?.toggleSplit()") }
    func palette() { eval("window.termpadBridge?.palette()") }
    func updateAll() { eval("window.termpadBridge?.updateAll?.()") }
    func focus() { eval("window.termpadBridge?.focus()") }
    func openSettings() { onOpenSettings?() }

    /// Item 15: entrega à página a imagem copiada no iPad (ela confere o tipo, envia ao Mac e escreve o caminho).
    func pasteImage(_ data: Data, mime: String) {
        guard !switching else { return }
        webView?.callAsyncJavaScript(
            "window.termpadBridge?.pasteImage(data, type)",
            arguments: ["data": data.base64EncodedString(), "type": mime],
            in: nil,
            in: .page
        ) { result in
            if case .failure(let error) = result { print("[termpad] colar imagem: \(error.localizedDescription)") }
        }
    }

    func reload() {
        loadError = nil
        displayedURL = nil
        onDisplayed?(nil)
        isLoading = true
        if let url = currentURL ?? webView?.url {
            // Endereço novo: com o mesmo, só o `#t=` muda, o WebKit não recarrega e o "Conectando" fica preso.
            var request = URLRequest(url: ConnectionConfig.forcedReloadURL(url, nonce: UUID().uuidString), cachePolicy: .reloadIgnoringLocalCacheData)
            request.timeoutInterval = 10
            webView?.load(request)
        } else {
            webView?.reload()
        }
    }

    private func eval(_ js: String) {
        guard !previewShown else { return } // ⌘W e companhia não mexem no terminal escondido atrás do site
        guard !switching, let webView else {
            print("[termpad] eval skipped: webView is nil (\(js))")
            return
        }
        webView.evaluateJavaScript(js) { _, error in
            if let error {
                print("[termpad] JS error for \(js): \(error.localizedDescription)")
            }
        }
    }
}

/// Páginas vivas (2.6): uma ponte por servidor aberto. `front` é a da tela; menus e atalhos só falam com ela.
@MainActor
final class LivePages: ObservableObject {
    @Published private(set) var live = LivePageSet()
    private var bridges: [UUID: TerminalBridge] = [:]
    private var watchers: [UUID: AnyCancellable] = [:]
    /// Enquanto não há servidor na tela: os menus continuam existindo, sem página.
    private let idle = TerminalBridge()
    /// Liga os avisos de uma ponte nova ao app.
    var onCreate: ((UUID, TerminalBridge) -> Void)?

    var front: TerminalBridge { live.shown.flatMap { bridges[$0] } ?? idle }
    /// Ordem fixa: a troca não reorganiza as views.
    var ids: [UUID] { live.ids.sorted { $0.uuidString < $1.uuidString } }
    func bridge(_ id: UUID) -> TerminalBridge? { bridges[id] }

    /// Quem teria de fechar para `id` aparecer.
    func victim(_ id: UUID, sameSystem: (UUID) -> Bool) -> TerminalBridge? {
        live.victim(showing: id, sameSystem: sameSystem).flatMap { bridges[$0] }
    }

    func show(_ id: UUID, sameSystem: (UUID) -> Bool) {
        guard live.shown != id else { return }
        let old = front
        if bridges[id] == nil { create(id) }
        var next = live
        if let out = next.show(id, sameSystem: sameSystem) { drop(out) }
        old.isFront = false
        bridges[id]?.isFront = true
        live = next
        if let page = bridges[id], page.needsRevival || page.loadError != nil { page.revive() }
    }

    func preload(_ id: UUID, sameSystem: (UUID) -> Bool) {
        var next = live
        guard next.preload(id, sameSystem: sameSystem) else { return }
        create(id)
        live = next
    }

    func keep(_ existing: Set<UUID>) {
        var next = live
        let gone = next.keep(existing)
        guard !gone.isEmpty else { return }
        gone.forEach(drop)
        live = next
    }

    private func create(_ id: UUID) {
        let bridge = TerminalBridge()
        bridges[id] = bridge
        // A tela mostra "conectando" e erro da ponte da frente: repassa as mudanças dela.
        watchers[id] = bridge.objectWillChange.sink { [weak self] _ in self?.objectWillChange.send() }
        onCreate?(id, bridge)
    }

    private func drop(_ id: UUID) {
        bridges[id]?.isFront = false
        bridges[id] = nil
        watchers[id] = nil
    }
}

/// Subclasse de WKWebView que captura atalhos do Magic Keyboard diretamente na responder chain,
/// garantindo que Cmd+T, Cmd+W, Cmd+1..9, Cmd+K etc. funcionem mesmo com o foco dentro do xterm.js.
final class TermpadWKWebView: WKWebView {
    weak var bridge: TerminalBridge?

    private func makeCommand(
        _ title: String,
        input: String,
        modifiers: UIKeyModifierFlags,
        action: Selector
    ) -> UIKeyCommand {
        let cmd = UIKeyCommand(title: title, action: action, input: input, modifierFlags: modifiers)
        cmd.wantsPriorityOverSystemBehavior = true
        return cmd
    }

    private static let customActions: Set<Selector> = [
        #selector(handleNewTab),
        #selector(handleCloseTab),
        #selector(handlePrevTab),
        #selector(handleNextTab),
        #selector(handleClear),
        #selector(handleFind),
        #selector(handleToggleSplit),
        #selector(handlePalette),
        #selector(handleZoomIn),
        #selector(handleZoomOut),
        #selector(handleZoomReset),
        #selector(handleReload),
        #selector(handleSettings),
        #selector(handleTab1),
        #selector(handleTab2),
        #selector(handleTab3),
        #selector(handleTab4),
        #selector(handleTab5),
        #selector(handleTab6),
        #selector(handleTab7),
        #selector(handleTab8),
        #selector(handleTab9),
    ]

    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
        if Self.customActions.contains(action) {
            return true
        }
        if action == #selector(paste(_:)), Self.hasOnlyImage { return true }
        return super.canPerformAction(action, withSender: sender)
    }

    private static var hasOnlyImage: Bool {
        let board = UIPasteboard.general
        return ConnectionConfig.shouldPasteImage(hasImages: board.hasImages, hasStrings: board.hasStrings)
    }

    /// Item 15: o campo do terminal só aceita texto, então o WebKit recusa um ⌘V só com imagem e o pedido
    /// sobe até aqui. Com texto na área de transferência, nada muda.
    override func paste(_ sender: Any?) {
        guard Self.hasOnlyImage else {
            super.paste(sender)
            return
        }
        let board = UIPasteboard.general
        var image: (data: Data, mime: String)?
        if let format = ConnectionConfig.pastedImageFormat(types: board.types), let data = board.data(forPasteboardType: format.uti) {
            image = (data, format.mime)
        } else if let data = board.image?.pngData() {
            image = (data, "image/png") // HEIC, TIFF…: converte
        }
        guard let image else { return }
        guard image.data.count <= ConnectionConfig.maxPastedImageBytes else {
            NotificationManager.shared.notify(title: "Imagem muito grande", body: "O limite para colar é 20 MB.")
            return
        }
        Task { @MainActor in bridge?.pasteImage(image.data, mime: image.mime) }
    }

    override var keyCommands: [UIKeyCommand]? {
        [
            makeCommand("Nova aba", input: "t", modifiers: .command, action: #selector(handleNewTab)),
            makeCommand("Fechar aba", input: "w", modifiers: .command, action: #selector(handleCloseTab)),
            makeCommand("Aba anterior", input: "[", modifiers: [.command, .shift], action: #selector(handlePrevTab)),
            makeCommand("Próxima aba", input: "]", modifiers: [.command, .shift], action: #selector(handleNextTab)),
            makeCommand("Limpar tela", input: "k", modifiers: .command, action: #selector(handleClear)),
            makeCommand("Buscar no terminal", input: "f", modifiers: .command, action: #selector(handleFind)),
            makeCommand("Dividir tela", input: "\\", modifiers: .command, action: #selector(handleToggleSplit)),
            makeCommand("Paleta de comandos", input: "p", modifiers: [.command, .shift], action: #selector(handlePalette)),
            makeCommand("Aumentar fonte", input: "=", modifiers: .command, action: #selector(handleZoomIn)),
            makeCommand("Diminuir fonte", input: "-", modifiers: .command, action: #selector(handleZoomOut)),
            makeCommand("Resetar fonte", input: "0", modifiers: .command, action: #selector(handleZoomReset)),
            makeCommand("Recarregar", input: "r", modifiers: .command, action: #selector(handleReload)),
            makeCommand("Configurar servidor", input: ",", modifiers: .command, action: #selector(handleSettings)),
            makeCommand("Ir para aba 1", input: "1", modifiers: .command, action: #selector(handleTab1)),
            makeCommand("Ir para aba 2", input: "2", modifiers: .command, action: #selector(handleTab2)),
            makeCommand("Ir para aba 3", input: "3", modifiers: .command, action: #selector(handleTab3)),
            makeCommand("Ir para aba 4", input: "4", modifiers: .command, action: #selector(handleTab4)),
            makeCommand("Ir para aba 5", input: "5", modifiers: .command, action: #selector(handleTab5)),
            makeCommand("Ir para aba 6", input: "6", modifiers: .command, action: #selector(handleTab6)),
            makeCommand("Ir para aba 7", input: "7", modifiers: .command, action: #selector(handleTab7)),
            makeCommand("Ir para aba 8", input: "8", modifiers: .command, action: #selector(handleTab8)),
            makeCommand("Ir para aba 9", input: "9", modifiers: .command, action: #selector(handleTab9)),
        ]
    }

    override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
        guard bridge?.switching != true else { return }
        for press in presses {
            guard let key = press.key else { continue }
            let mods = key.modifierFlags.intersection([.command, .control, .alternate, .shift])
            if mods == .command, let idx = Self.tabIndex(for: key.keyCode) {
                Task { @MainActor in bridge?.gotoTab(idx) }
                return
            }
        }
        super.pressesBegan(presses, with: event)
    }

    private static func tabIndex(for code: UIKeyboardHIDUsage) -> Int? {
        switch code {
        case .keyboard1: return 0
        case .keyboard2: return 1
        case .keyboard3: return 2
        case .keyboard4: return 3
        case .keyboard5: return 4
        case .keyboard6: return 5
        case .keyboard7: return 6
        case .keyboard8: return 7
        case .keyboard9: return 8
        default: return nil
        }
    }

    @objc private func handleNewTab() { Task { @MainActor in bridge?.newTab() } }
    @objc private func handleCloseTab() { Task { @MainActor in bridge?.closeTab() } }
    @objc private func handlePrevTab() { Task { @MainActor in bridge?.prevTab() } }
    @objc private func handleNextTab() { Task { @MainActor in bridge?.nextTab() } }
    @objc private func handleClear() { Task { @MainActor in bridge?.clear() } }
    @objc private func handleFind() { Task { @MainActor in bridge?.find() } }
    @objc private func handleToggleSplit() { Task { @MainActor in bridge?.toggleSplit() } }
    @objc private func handlePalette() { Task { @MainActor in bridge?.palette() } }
    @objc private func handleZoomIn() { Task { @MainActor in bridge?.zoomIn() } }
    @objc private func handleZoomOut() { Task { @MainActor in bridge?.zoomOut() } }
    @objc private func handleZoomReset() { Task { @MainActor in bridge?.zoomReset() } }
    @objc private func handleReload() { Task { @MainActor in bridge?.reload() } }
    @objc private func handleSettings() { Task { @MainActor in bridge?.openSettings() } }
    @objc private func handleTab1() { Task { @MainActor in bridge?.gotoTab(0) } }
    @objc private func handleTab2() { Task { @MainActor in bridge?.gotoTab(1) } }
    @objc private func handleTab3() { Task { @MainActor in bridge?.gotoTab(2) } }
    @objc private func handleTab4() { Task { @MainActor in bridge?.gotoTab(3) } }
    @objc private func handleTab5() { Task { @MainActor in bridge?.gotoTab(4) } }
    @objc private func handleTab6() { Task { @MainActor in bridge?.gotoTab(5) } }
    @objc private func handleTab7() { Task { @MainActor in bridge?.gotoTab(6) } }
    @objc private func handleTab8() { Task { @MainActor in bridge?.gotoTab(7) } }
    @objc private func handleTab9() { Task { @MainActor in bridge?.gotoTab(8) } }
}

/// Moldura de uma página viva. Escondida, a página sai da janela: ela mesma passa a se declarar "não visível"
/// ao servidor (os avisos daquele sistema continuam chegando) e para de receber teclado e toques.
final class PageHostView: UIView {
    let webView: TermpadWKWebView

    init(webView: TermpadWKWebView) {
        self.webView = webView
        super.init(frame: .zero)
        backgroundColor = .black
        isHidden = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("sem storyboard") }

    // Escondida também acompanha o tamanho da tela: ao voltar, o terminal já está na medida certa.
    override func layoutSubviews() {
        super.layoutSubviews()
        if webView.frame != bounds { webView.frame = bounds }
        updateWindowControls()
    }

    override func safeAreaInsetsDidChange() {
        super.safeAreaInsetsDidChange()
        setNeedsLayout()
    }

    /// O iPadOS diz quanto a borda precisa recuar para não ficar debaixo dos controles da janela.
    private func updateWindowControls() {
        guard #available(iOS 26.0, *), window != nil else { return }
        let inset = edgeInsets(for: .safeArea(cornerAdaptation: .horizontal)).left - safeAreaInsets.left
        webView.bridge?.windowControls = max(0, inset)
    }

    func setFront(_ front: Bool) {
        guard front != (webView.superview === self) else { return }
        if front {
            isHidden = false
            webView.frame = bounds
            addSubview(webView)
            // Primeiro a página aparece; o teclado, que é a parte demorada, vem no quadro seguinte.
            DispatchQueue.main.async { [self] in
                guard webView.superview === self else { return }
                webView.becomeFirstResponder()
                webView.bridge?.focus()
            }
        } else {
            webView.endEditing(true)
            webView.removeFromSuperview()
            isHidden = true
        }
    }
}

/// WKWebView em tela cheia real do iPadOS, fundo preto sem flash branco e relato claro de erros.
struct TerminalWebView: UIViewRepresentable {
    let url: URL
    let bridge: TerminalBridge
    let isFront: Bool

    func makeCoordinator() -> Coordinator {
        Coordinator(bridge: bridge)
    }

    func makeUIView(context: Context) -> PageHostView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        // Página viva fora da janela: sem isto o WebKit a suspende e a conexão cai.
        config.preferences.inactiveSchedulingPolicy = .none
        config.userContentController.add(context.coordinator, name: "termpadNotify")
        config.userContentController.add(context.coordinator, name: "termpadToken")
        config.userContentController.add(context.coordinator, name: "termpadCopy")
        config.userContentController.add(context.coordinator, name: "termpadAwake")
        config.userContentController.add(context.coordinator, name: "termpadSettings")
        config.userContentController.add(context.coordinator, name: "termpadSystem")
        config.userContentController.add(context.coordinator, name: "termpadSystemRequest")
        config.userContentController.add(context.coordinator, name: "termpadPreview")

        let webView = TermpadWKWebView(frame: .zero, configuration: config)
        webView.bridge = bridge
        // isOpaque = false evita a tela branca padrão do WebKit antes/durante carregamento.
        webView.isOpaque = false
        webView.backgroundColor = .black
        webView.scrollView.backgroundColor = .black
        webView.scrollView.bounces = false
        // Rolagem ligada: com ela desligada, o iPadOS fica com o gesto do trackpad (aparecia a
        // barra cinza e nada rolava) e o WebKit não entrega a roda à página, que é quem rola o
        // terminal (item 11). A janela em si nunca sai do lugar: o delegate a prende em zero.
        webView.scrollView.isScrollEnabled = true
        webView.scrollView.showsVerticalScrollIndicator = false
        webView.scrollView.showsHorizontalScrollIndicator = false
        webView.scrollView.delegate = context.coordinator
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.allowsBackForwardNavigationGestures = false
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator

        bridge.webView = webView
        let host = PageHostView(webView: webView)
        host.setFront(isFront)
        context.coordinator.load(url: url, in: webView)
        return host
    }

    func updateUIView(_ host: PageHostView, context: Context) {
        let webView = host.webView
        host.setFront(isFront)
        if !isFront { context.coordinator.setAwake(false) }
        webView.bridge = bridge
        bridge.webView = webView
        if let adopted = bridge.adoptedURL, adopted == url {
            // O token novo veio da própria página: ela já está conectada com ele, não recarrega.
            bridge.adoptedURL = nil
            context.coordinator.lastLoadedURL = url
            bridge.adoptDisplay(url)
            return
        }
        if context.coordinator.lastLoadedURL != url {
            // Só o #t= mudou (QR reescaneado): carregar a mesma URL seria troca de âncora, sem
            // recarregar. Um parâmetro de controle novo força o reload completo da página.
            let requestURL = ConnectionConfig.isTokenOnlyChange(from: context.coordinator.lastLoadedURL, to: url)
                ? ConnectionConfig.forcedReloadURL(url, nonce: UUID().uuidString)
                : url
            context.coordinator.load(url: url, requestURL: requestURL, in: webView)
        }
    }

    static func dismantleUIView(_ host: PageHostView, coordinator: Coordinator) {
        let uiView = host.webView
        uiView.stopLoading()
        uiView.configuration.userContentController.removeScriptMessageHandler(forName: "termpadNotify")
        uiView.configuration.userContentController.removeScriptMessageHandler(forName: "termpadToken")
        uiView.configuration.userContentController.removeScriptMessageHandler(forName: "termpadCopy")
        uiView.configuration.userContentController.removeScriptMessageHandler(forName: "termpadSystemRequest")
        uiView.configuration.userContentController.removeScriptMessageHandler(forName: "termpadPreview")
        uiView.configuration.userContentController.removeScriptMessageHandler(forName: "termpadSystem")
        uiView.configuration.userContentController.removeScriptMessageHandler(forName: "termpadSettings")
        uiView.configuration.userContentController.removeScriptMessageHandler(forName: "termpadAwake")
        coordinator.setAwake(false)
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, WKDownloadDelegate, UIDocumentPickerDelegate, UIScrollViewDelegate {
        let bridge: TerminalBridge
        var lastLoadedURL: URL?
        private var currentNavigation: WKNavigation?
        private var downloadDestinations: [ObjectIdentifier: URL] = [:]
        private var activeExportDirs: [ObjectIdentifier: URL] = [:]
        private var awakeExpiry: Task<Void, Never>?
        private var lastRevival: Date?
        /// Quem pediu a tela ligada por último: uma página não desliga o pedido da outra.
        @MainActor private static weak var awakeOwner: Coordinator?
        /// Só na primeira página do app: a segunda não pode apagar um download em andamento da outra.
        private static let cleanupOnce: Void = cleanupStaleDownloads()

        init(bridge: TerminalBridge) {
            self.bridge = bridge
            super.init()
            _ = Self.cleanupOnce
        }

        /// A página ocupa a tela inteira e rola por dentro (xterm). A janela do WebView fica sempre
        /// em zero: nem o trackpad nem o teclado abrindo a empurram (item 11).
        func scrollViewDidScroll(_ scrollView: UIScrollView) {
            if scrollView.contentOffset != .zero { scrollView.contentOffset = .zero }
        }

        /// Item 18: tela ligada enquanto uma IA trabalha. O pedido vence sozinho se a página não renovar.
        @MainActor
        func setAwake(_ on: Bool) {
            awakeExpiry?.cancel()
            awakeExpiry = nil
            guard on, bridge.isFront else {
                if Self.awakeOwner === self {
                    Self.awakeOwner = nil
                    UIApplication.shared.isIdleTimerDisabled = false
                }
                return
            }
            Self.awakeOwner = self
            UIApplication.shared.isIdleTimerDisabled = true
            awakeExpiry = Task { @MainActor in
                try? await Task.sleep(nanoseconds: ConnectionConfig.pageAwakeSeconds * 1_000_000_000)
                guard !Task.isCancelled, Self.awakeOwner === self else { return }
                Self.awakeOwner = nil
                UIApplication.shared.isIdleTimerDisabled = false
            }
        }

        /// O iPadOS encerrou a página (falta de memória). O que roda no servidor não se perde.
        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            setAwake(false)
            bridge.displayedURL = nil
            bridge.switching = false
            webView.isUserInteractionEnabled = true
            let last = lastRevival.map { Date().timeIntervalSince($0) }
            switch PageRevival.after(isFront: bridge.isFront, sinceLast: last) {
            case .whenShown:
                bridge.needsRevival = true
                bridge.onDisplayed?(nil)
            case .now:
                lastRevival = Date()
                bridge.revive()
            case .giveUp:
                bridge.isLoading = false
                bridge.loadError = "O iPad encerrou esta página por falta de memória."
                bridge.onDisplayed?(nil)
            }
        }

        /// Página nova (recarga ou troca de servidor): a tela volta ao normal até ela pedir de novo.
        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
            setAwake(false)
            currentNavigation = navigation
        }

        // Só perde a confirmação quando o novo documento toma a tela (downloads não contam).
        func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
            guard navigation === currentNavigation else { return }
            bridge.displayedURL = nil
            Task { @MainActor in
                self.bridge.isLoading = true
                self.bridge.onDisplayed?(nil)
            }
        }

        private static func cleanupStaleDownloads() {
            let tmp = FileManager.default.temporaryDirectory
            guard let entries = try? FileManager.default.contentsOfDirectory(
                at: tmp,
                includingPropertiesForKeys: nil
            ) else { return }
            for entry in entries where entry.lastPathComponent.hasPrefix("termpad-downloads-") {
                try? FileManager.default.removeItem(at: entry)
            }
        }

        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            if message.name == "termpadSystemRequest" {
                let origin = message.frameInfo.securityOrigin
                guard bridge.isFront, !bridge.switching, !bridge.isLoading,
                      bridge.displayedURL == lastLoadedURL,
                      let loadedURL = lastLoadedURL,
                      let loaded = ConnectionConfig.parse(rawLink: loadedURL.absoluteString),
                      let request = SystemSwitchRequest.fromPageMessage(message.body,
                        isMainFrame: message.frameInfo.isMainFrame, scheme: origin.protocol,
                        host: origin.host, port: origin.port, baseURL: loaded.baseURL)
                else { return }
                bridge.onSystemRequest?(request)
                return
            }
            if message.name == "termpadSystem" {
                let origin = message.frameInfo.securityOrigin
                guard bridge.isFront, !bridge.switching, !bridge.isLoading,
                      bridge.displayedURL == lastLoadedURL,
                      let loadedURL = lastLoadedURL,
                      let loaded = ConnectionConfig.parse(rawLink: loadedURL.absoluteString),
                      let system = SwitchSystem.fromPageMessage(message.body,
                        isMainFrame: message.frameInfo.isMainFrame, scheme: origin.protocol,
                        host: origin.host, port: origin.port, baseURL: loaded.baseURL)
                else { return }
                bridge.onSwitchSystem?(system)
                return
            }
            if message.name == "termpadSettings" {
                let origin = message.frameInfo.securityOrigin
                guard bridge.isFront, !bridge.switching, let loadedURL = lastLoadedURL,
                      let loaded = ConnectionConfig.parse(rawLink: loadedURL.absoluteString),
                      ConnectionConfig.isSettingsRequest(message.body, isMainFrame: message.frameInfo.isMainFrame,
                        originScheme: origin.protocol, originHost: origin.host, originPort: origin.port, baseURL: loaded.baseURL)
                else { return }
                Task { @MainActor in bridge.openSettings() }
                return
            }
            if message.name == "termpadAwake" {
                let origin = message.frameInfo.securityOrigin
                guard let loadedURL = lastLoadedURL,
                      let loaded = ConnectionConfig.parse(rawLink: loadedURL.absoluteString),
                      let on = ConnectionConfig.awakeFromPageMessage(
                        message.body,
                        isMainFrame: message.frameInfo.isMainFrame,
                        originScheme: origin.protocol,
                        originHost: origin.host,
                        originPort: origin.port,
                        baseURL: loaded.baseURL
                      )
                else { return }
                setAwake(on)
                return
            }
            if message.name == "termpadPreview" {
                let origin = message.frameInfo.securityOrigin
                guard bridge.isFront, let loadedURL = lastLoadedURL,
                      let loaded = ConnectionConfig.parse(rawLink: loadedURL.absoluteString),
                      let request = ConnectionConfig.previewFromPageMessage(
                        message.body,
                        isMainFrame: message.frameInfo.isMainFrame,
                        originScheme: origin.protocol,
                        originHost: origin.host,
                        originPort: origin.port,
                        baseURL: loaded.baseURL
                      )
                else { return }
                Task { @MainActor in bridge.openPreview(request) }
                return
            }
            if message.name == "termpadCopy" {
                // Item 11: seleção feita com o dedo vai direto para a área de transferência do iPad.
                let origin = message.frameInfo.securityOrigin
                guard bridge.isFront, let loadedURL = lastLoadedURL,
                      let loaded = ConnectionConfig.parse(rawLink: loadedURL.absoluteString),
                      let text = ConnectionConfig.copyTextFromPageMessage(
                        message.body,
                        isMainFrame: message.frameInfo.isMainFrame,
                        originScheme: origin.protocol,
                        originHost: origin.host,
                        originPort: origin.port,
                        baseURL: loaded.baseURL
                      )
                else { return }
                Task { @MainActor in UIPasteboard.general.string = text }
                return
            }
            if message.name == "termpadToken" {
                let origin = message.frameInfo.securityOrigin
                // O endereço carregado tem o servidor e o token atual (#t=).
                guard bridge.isFront, let loadedURL = lastLoadedURL,
                      let loaded = ConnectionConfig.parse(rawLink: loadedURL.absoluteString),
                      let token = ConnectionConfig.tokenFromPageMessage(
                        message.body,
                        isMainFrame: message.frameInfo.isMainFrame,
                        originScheme: origin.protocol,
                        originHost: origin.host,
                        originPort: origin.port,
                        baseURL: loaded.baseURL,
                        currentToken: loaded.token
                      )
                else { return }
                Task { @MainActor in bridge.onPageToken?(token) }
                return
            }
            guard message.name == "termpadNotify",
                  let dict = message.body as? [String: Any],
                  let title = dict["title"] as? String,
                  let body = dict["body"] as? String
            else {
                return
            }
            NotificationManager.shared.notify(title: title, body: body)
        }

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction,
            decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
        ) {
            guard let url = navigationAction.request.url else {
                decisionHandler(.cancel)
                return
            }
            let decision = ConnectionConfig.navigationDecision(
                for: url,
                allowedURL: lastLoadedURL,
                shouldPerformDownload: navigationAction.shouldPerformDownload
            )
            switch decision {
            case .allow:
                decisionHandler(.allow)
            case .download:
                decisionHandler(.download)
            case .openExternally:
                UIApplication.shared.open(url)
                decisionHandler(.cancel)
            case .cancel:
                decisionHandler(.cancel)
            }
        }

        func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
            download.delegate = self
        }

        func download(
            _ download: WKDownload,
            decideDestinationUsing response: URLResponse,
            suggestedFilename: String,
            completionHandler: @escaping (URL?) -> Void
        ) {
            let safeName = (suggestedFilename as NSString).lastPathComponent
            let finalName = safeName.isEmpty ? "download.bin" : safeName
            let dir = FileManager.default.temporaryDirectory
                .appendingPathComponent("termpad-downloads-\(UUID().uuidString)", isDirectory: true)
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let dest = dir.appendingPathComponent(finalName)
            downloadDestinations[ObjectIdentifier(download)] = dest
            completionHandler(dest)
        }

        func downloadDidFinish(_ download: WKDownload) {
            let key = ObjectIdentifier(download)
            guard let fileURL = downloadDestinations.removeValue(forKey: key) else { return }
            let filename = fileURL.lastPathComponent
            Task { @MainActor in
                presentExportPicker(for: fileURL)
                let escaped = filename
                    .replacingOccurrences(of: "\\", with: "\\\\")
                    .replacingOccurrences(of: "'", with: "\\'")
                bridge.webView?.evaluateJavaScript("window.termpadBridge?.onDownloadComplete('\(escaped)')", completionHandler: nil)
            }
        }

        func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
            downloadDestinations.removeValue(forKey: ObjectIdentifier(download))
            Task { @MainActor in
                bridge.webView?.evaluateJavaScript("window.termpadBridge?.onDownloadFailed()", completionHandler: nil)
            }
        }

        @MainActor
        private func presentExportPicker(for fileURL: URL) {
            guard let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene,
                  let root = scene.windows.first(where: { $0.isKeyWindow })?.rootViewController
            else {
                try? FileManager.default.removeItem(at: fileURL.deletingLastPathComponent())
                return
            }
            var top = root
            while let presented = top.presentedViewController {
                top = presented
            }
            let picker = UIDocumentPickerViewController(forExporting: [fileURL], asCopy: true)
            picker.delegate = self
            activeExportDirs[ObjectIdentifier(picker)] = fileURL.deletingLastPathComponent()
            top.present(picker, animated: true)
        }

        func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
            cleanupExportDir(for: controller)
        }

        func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
            cleanupExportDir(for: controller)
        }

        private func cleanupExportDir(for controller: UIDocumentPickerViewController) {
            if let dir = activeExportDirs.removeValue(forKey: ObjectIdentifier(controller)) {
                try? FileManager.default.removeItem(at: dir)
            }
        }

        func webView(
            _ webView: WKWebView,
            createWebViewWith configuration: WKWebViewConfiguration,
            for navigationAction: WKNavigationAction,
            windowFeatures: WKWindowFeatures
        ) -> WKWebView? {
            if let url = navigationAction.request.url,
               let scheme = url.scheme?.lowercased(),
               (scheme == "http" || scheme == "https") {
                UIApplication.shared.open(url)
            }
            return nil
        }

        /// `url` é a URL lógica do servidor (comparada em updateUIView); `requestURL` é a que vai
        /// de fato para o WebKit (igual, ou com `termpad_reload` para forçar recarga).
        func load(url: URL, requestURL: URL? = nil, in webView: WKWebView) {
            lastLoadedURL = url
            bridge.displayedURL = nil
            Task { @MainActor in
                bridge.onDisplayed?(nil)
                bridge.currentURL = url
                bridge.loadError = nil
                bridge.isLoading = true
            }
            var request = URLRequest(url: requestURL ?? url, cachePolicy: .reloadIgnoringLocalCacheData)
            request.timeoutInterval = 10
            currentNavigation = webView.load(request)
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            Task { @MainActor in
                guard navigation === self.currentNavigation,
                      let expected = self.lastLoadedURL, let shown = webView.url,
                      let config = ConnectionConfig.parse(rawLink: expected.absoluteString),
                      ConnectionConfig.isSameOrigin(scheme: shown.scheme ?? "", host: shown.host ?? "",
                        port: shown.port ?? 0, baseURL: config.baseURL) else { return }
                self.bridge.displayedURL = expected
                self.bridge.switching = false
                webView.isUserInteractionEnabled = true
                self.bridge.isLoading = false
                self.bridge.loadError = nil
                self.bridge.onDisplayed?(expected)
                self.bridge.publishSystems()
            }
            webView.evaluateJavaScript("window.termpadBridge?.focus()", completionHandler: nil)
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            report(error)
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            report(error)
        }

        private func report(_ error: Error) {
            let ns = error as NSError
            if ns.domain == NSURLErrorDomain && ns.code == NSURLErrorCancelled { return }
            Task { @MainActor in
                bridge.isLoading = false
                bridge.loadError = error.localizedDescription
                bridge.displayedURL = nil
                bridge.switching = false
                bridge.webView?.isUserInteractionEnabled = true
                bridge.onDisplayed?(nil)
            }
        }
    }
}
