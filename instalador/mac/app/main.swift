// TermPad.app: desenha as perguntas do instalador. Quem decide o que perguntar e o que fazer é src/setup-janelas.ts,
// que roda com o Node do pacote; aqui só há tela. A conversa são linhas de JSON (veja o começo daquele arquivo).
//
// --demo            todas as janelas, sem mudar nada no Mac
// --fotos <pasta>   grava uma imagem de cada janela e segue pelo botão principal (junto com --demo)
// --xcode           nas fotos, escolhe o caminho do Xcode
import AppKit
import SwiftUI

struct Button_: Decodable, Identifiable { let id: String; let label: String }
struct Card: Decodable, Identifiable {
    let id, icon, title, badge, text, button: String
    let items: [String]
}
struct Screen: Decodable {
    let id: Int
    let title: String
    let lines: [String]
    let buttons: [Button_]
    let cards: [Card]?
    let busy: Bool?
}

let args = CommandLine.arguments
/// Português para quem usa o Mac em português; inglês para os outros. --idioma pt|en serve para conferir as telas.
let language = args.firstIndex(of: "--idioma").flatMap { $0 + 1 < args.count ? args[$0 + 1] : nil }
    ?? ((Locale.preferredLanguages.first ?? "pt").lowercased().hasPrefix("pt") ? "pt" : "en")
func tr(_ pt: String, _ en: String) -> String { language == "en" ? en : pt }
let demo = args.contains("--demo")
let photoDir = args.firstIndex(of: "--fotos").flatMap { $0 + 1 < args.count ? URL(fileURLWithPath: args[$0 + 1]) : nil }

final class Engine: ObservableObject {
    @Published var screen: Screen?
    @Published var failure: String?
    @Published var picked = ""
    private let process = Process()
    private let input = Pipe()
    private var buffer = Data()

    func start() {
        // …/termpad/instalador/mac/TermPad.app → …/termpad
        let root = Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let output = Pipe()
        process.executableURL = root.appendingPathComponent("runtime/bin/node")
        process.arguments = [root.appendingPathComponent("src/setup-janelas.ts").path] + (demo ? ["--demo"] : [])
        process.currentDirectoryURL = root
        process.environment = ProcessInfo.processInfo.environment.merging(["TERMPAD_LANG": language]) { $1 }
        process.standardInput = input
        process.standardOutput = output
        output.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            if data.isEmpty { handle.readabilityHandler = nil }
            DispatchQueue.main.async { self?.receive(data) }
        }
        process.terminationHandler = { p in
            DispatchQueue.main.async {
                if p.terminationStatus == 0 { NSApp.terminate(nil) } else { self.fail() }
            }
        }
        do { try process.run() } catch { fail() }
    }

    private func fail() {
        failure = tr("As perguntas pararam no meio. O que você já respondeu continua valendo. Abra o instalador de novo para continuar.",
                     "The questions stopped halfway. Your answers so far still count. Open the installer again to continue.")
    }

    private func receive(_ data: Data) {
        buffer.append(data)
        while let end = buffer.firstIndex(of: 10) {
            let line = buffer[buffer.startIndex..<end]
            buffer.removeSubrange(buffer.startIndex...end)
            guard let next = try? JSONDecoder().decode(Screen.self, from: line) else { continue }
            picked = next.cards?.first?.id ?? ""
            screen = next
        }
    }

    func answer(_ id: String) {
        guard let current = screen, process.isRunning,
              let data = try? JSONSerialization.data(withJSONObject: ["id": current.id, "answer": id]) else { return }
        try? input.fileHandleForWriting.write(contentsOf: data + Data([10]))
    }

    /// Fechar a janela encerra a conversa; o outro lado para sem responder nada.
    func close() { try? input.fileHandleForWriting.close() }
}

/// Os ícones são os do próprio Mac; sem o Xcode instalado, um martelo no lugar.
struct AppIcon: View {
    let name: String
    var body: some View {
        // Caminho verdadeiro: /Applications/Safari.app é um atalho, e o ícone viria com a setinha.
        let path = URL(fileURLWithPath: name == "safari" ? "/Applications/Safari.app" : "/Applications/Xcode.app").resolvingSymlinksInPath().path
        if FileManager.default.fileExists(atPath: path) {
            Image(nsImage: NSWorkspace.shared.icon(forFile: path)).resizable().frame(width: 84, height: 84)
        } else {
            Image(systemName: name == "safari" ? "safari.fill" : "hammer.fill").font(.system(size: 38)).foregroundStyle(.white)
                .frame(width: 70, height: 70).background(Color.blue, in: RoundedRectangle(cornerRadius: 16)).padding(7)
        }
    }
}

struct CardView: View {
    let card: Card
    let on: Bool
    let pick: () -> Void
    var body: some View {
        Button(action: pick) {
            VStack(spacing: 6) {
                AppIcon(name: card.icon)
                Text(card.title).font(.title3.bold())
                Text(card.badge).font(.callout.weight(on ? .semibold : .regular)).foregroundStyle(on ? Color.accentColor : .secondary)
                VStack(alignment: .leading, spacing: 5) {
                    Text(card.text).fixedSize(horizontal: false, vertical: true).padding(.bottom, 4)
                    ForEach(card.items, id: \.self) { item in
                        HStack(alignment: .firstTextBaseline, spacing: 6) { Text("•"); Text(item).fixedSize(horizontal: false, vertical: true) }
                    }
                }.frame(maxWidth: .infinity, alignment: .leading).padding(.top, 4)
                Spacer(minLength: 0)
            }
            .padding(18).frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(on ? Color.accentColor : Color.gray.opacity(0.3), lineWidth: on ? 3 : 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(card.title). \(card.badge). \(card.text) \(card.items.joined(separator: ". "))")
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

struct Content: View {
    @ObservedObject var engine: Engine
    var body: some View {
        VStack(spacing: 12) {
            if let failure = engine.failure {
                message(tr("Algo deu errado", "Something went wrong"), [failure])
                HStack { Button(tr("Fechar", "Close")) { NSApp.terminate(nil) }.keyboardShortcut(.defaultAction) }
            } else if let s = engine.screen {
                if s.cards == nil { Image(nsImage: NSApp.applicationIconImage).resizable().frame(width: 76, height: 76) }
                message(s.title, s.lines)
                if let cards = s.cards {
                    HStack(alignment: .top, spacing: 16) {
                        ForEach(cards) { c in CardView(card: c, on: engine.picked == c.id) { engine.picked = c.id } }
                    }.frame(height: 335)
                }
                if s.busy == true { ProgressView().controlSize(.regular).padding(.vertical, 4) }
                buttons(s)
            } else {
                ProgressView()
            }
        }
        .controlSize(.large).padding(28).frame(width: engine.screen?.cards == nil ? 500 : 700)
        .fixedSize(horizontal: false, vertical: true)
        .background(Color(nsColor: .windowBackgroundColor))
    }

    private func message(_ title: String, _ lines: [String]) -> some View {
        VStack(spacing: 9) {
            Text(title).font(.title2.bold()).accessibilityAddTraits(.isHeader)
            ForEach(lines.filter { !$0.isEmpty }, id: \.self) { Text($0) }
        }.multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
    }

    private func buttons(_ s: Screen) -> some View {
        HStack(spacing: 10) {
            if let card = s.cards?.first(where: { $0.id == engine.picked }) {
                Spacer()
                Button(card.button) { engine.answer(card.id) }.keyboardShortcut(.defaultAction).buttonStyle(.borderedProminent)
            } else {
                ForEach(s.buttons) { x in
                    if x.id == s.buttons.last?.id && s.busy != true {
                        Button(x.label) { engine.answer(x.id) }.keyboardShortcut(.defaultAction).buttonStyle(.borderedProminent)
                    } else {
                        Button(x.label) { engine.answer(x.id) }
                    }
                }
            }
        }.padding(.top, 8)
    }
}

final class Delegate: NSObject, NSApplicationDelegate, NSWindowDelegate {
    let engine = Engine()
    var window: NSWindow!
    var photo = 0

    func applicationDidFinishLaunching(_ note: Notification) {
        let menu = NSMenu()
        let item = NSMenuItem()
        item.submenu = NSMenu()
        item.submenu?.addItem(withTitle: tr("Encerrar o TermPad", "Quit TermPad"), action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        menu.addItem(item)
        NSApp.mainMenu = menu

        let host = NSHostingController(rootView: Content(engine: engine))
        host.sizingOptions = [.preferredContentSize]
        window = NSWindow(contentViewController: host)
        window.title = tr("Instalar o TermPad", "Install TermPad") + (demo ? tr(" (demonstração)", " (demo)") : "")
        window.styleMask = [.titled, .closable, .miniaturizable]
        window.delegate = self
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        engine.start()
        if photoDir != nil { Timer.scheduledTimer(withTimeInterval: 1.2, repeats: true) { _ in self.takePhoto() } }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ note: Notification) { engine.close() }

    private var lastPhoto = -1
    private func takePhoto() {
        guard let dir = photoDir, let view = window.contentView, let s = engine.screen, s.id != lastPhoto,
              let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { return }
        lastPhoto = s.id
        photo += 1
        view.cacheDisplay(in: view.bounds, to: rep)
        try? rep.representation(using: .png, properties: [:])?.write(to: dir.appendingPathComponent(String(format: "janela-%02d.png", photo)))
        if s.busy != true { engine.answer(s.cards != nil ? (args.contains("--xcode") ? "xcode" : "safari") : s.buttons.last?.id ?? "") }
    }
}

signal(SIGPIPE, SIG_IGN) // o outro lado pode terminar antes da última resposta
let app = NSApplication.shared
let delegate = Delegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
