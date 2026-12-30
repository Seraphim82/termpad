import SwiftUI

@main
struct TermpadApp: App {
    @StateObject private var pages = LivePages()
    /// Menus e atalhos falam só com a página que está na tela.
    private var bridge: TerminalBridge { pages.front }
    @State private var showSettings = false

    init() {
        NotificationManager.shared.configure()
    }

    var body: some Scene {
        WindowGroup {
            ContentView(pages: pages, showSettings: $showSettings)
                .preferredColorScheme(.dark)
        }
        .commands {
            CommandGroup(replacing: .newItem) {
                Button("Nova aba") { bridge.newTab() }
                    .keyboardShortcut("t", modifiers: .command)

                Button("Fechar aba") { bridge.closeTab() }
                    .keyboardShortcut("w", modifiers: .command)

                Divider()

                Button("Aba anterior") { bridge.prevTab() }
                    .keyboardShortcut("[", modifiers: [.command, .shift])

                Button("Próxima aba") { bridge.nextTab() }
                    .keyboardShortcut("]", modifiers: [.command, .shift])

                Divider()

                Button("Ir para aba 1") { bridge.gotoTab(0) }
                    .keyboardShortcut("1", modifiers: .command)
                Button("Ir para aba 2") { bridge.gotoTab(1) }
                    .keyboardShortcut("2", modifiers: .command)
                Button("Ir para aba 3") { bridge.gotoTab(2) }
                    .keyboardShortcut("3", modifiers: .command)
                Button("Ir para aba 4") { bridge.gotoTab(3) }
                    .keyboardShortcut("4", modifiers: .command)
                Button("Ir para aba 5") { bridge.gotoTab(4) }
                    .keyboardShortcut("5", modifiers: .command)
                Button("Ir para aba 6") { bridge.gotoTab(5) }
                    .keyboardShortcut("6", modifiers: .command)
                Button("Ir para aba 7") { bridge.gotoTab(6) }
                    .keyboardShortcut("7", modifiers: .command)
                Button("Ir para aba 8") { bridge.gotoTab(7) }
                    .keyboardShortcut("8", modifiers: .command)
                Button("Ir para aba 9") { bridge.gotoTab(8) }
                    .keyboardShortcut("9", modifiers: .command)

                Divider()

                Button("Limpar tela") { bridge.clear() }
                    .keyboardShortcut("k", modifiers: .command)

                Button("Buscar no terminal") { bridge.find() }
                    .keyboardShortcut("f", modifiers: .command)

                Button("Dividir tela") { bridge.toggleSplit() }
                    .keyboardShortcut("\\", modifiers: .command)

                Button("Paleta de comandos") { bridge.palette() }
                    .keyboardShortcut("p", modifiers: [.command, .shift])

                Button("Aumentar fonte") { bridge.zoomIn() }
                    .keyboardShortcut("=", modifiers: .command)

                Button("Diminuir fonte") { bridge.zoomOut() }
                    .keyboardShortcut("-", modifiers: .command)

                Button("Tamanho padrão da fonte") { bridge.zoomReset() }
                    .keyboardShortcut("0", modifiers: .command)

                Button("Trocar tema") { bridge.cycleTheme() }

                Divider()

                Button("Recarregar") { bridge.reload() }
                    .keyboardShortcut("r", modifiers: .command)
            }

            // Substitui o item "Ajustes do App" do sistema, que também usa ⌘, — dois itens com
            // o mesmo atalho geram _UIMenuBuilderError e o sistema ficava com o ⌘, sem foco no terminal.
            // Menu Ajuda: versão do app e do Mac conectado (texto informativo, sem ação).
            CommandGroup(after: .help) {
                Button(
                    ConnectionConfig.versionLabel(
                        appVersion: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0",
                        serverVersion: bridge.serverVersion
                    )
                ) {}
                .disabled(true)

                Button("Reinstalar app agora (renovar assinatura)…") { bridge.onRedeploy?() }

                Button("Atualizar tudo…") { bridge.updateAll() }
            }

            CommandGroup(replacing: .appSettings) {
                Button("Configurar servidor…") { showSettings = true }
                    .keyboardShortcut(",", modifiers: .command)
            }
        }
    }
}
