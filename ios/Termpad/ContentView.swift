import SwiftUI

struct ContentView: View {
    @ObservedObject var bridge: TerminalBridge
    @Binding var showSettings: Bool

    @State private var vault: ServerVault = KeychainStore.loadVault()

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()

            if let active = vault.activeProfile, let url = active.launchURL {
                TerminalWebView(url: url, bridge: bridge)
                    .ignoresSafeArea()

                if bridge.isLoading {
                    VStack(spacing: 12) {
                        ProgressView()
                            .tint(.white)
                        Text("Conectando a \(active.name) (\(active.hostLabel))…")
                            .font(.footnote.monospaced())
                            .foregroundStyle(.secondary)
                    }
                    .padding(20)
                    .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 14))
                }

                if let error = bridge.loadError {
                    VStack(spacing: 14) {
                        Image(systemName: "wifi.exclamationmark")
                            .font(.largeTitle)
                            .foregroundStyle(.orange)
                        Text("Não foi possível conectar")
                            .font(.headline)
                            .foregroundStyle(.white)
                        Text(error)
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                        Text("\(active.name) · \(active.baseURL)")
                            .font(.caption.monospaced())
                            .foregroundStyle(.tertiary)
                        HStack(spacing: 12) {
                            Button("Tentar novamente") {
                                bridge.reload()
                            }
                            .buttonStyle(.borderedProminent)

                            Button("Servidores") {
                                showSettings = true
                            }
                            .buttonStyle(.bordered)
                        }
                    }
                    .padding(24)
                    .frame(maxWidth: 380)
                    .background(Color(white: 0.1), in: RoundedRectangle(cornerRadius: 16))
                    .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.white.opacity(0.15)))
                }
            } else {
                ServerManagerView(
                    vault: $vault,
                    canDismiss: false,
                    onSaveVault: persistVault,
                    onClose: { showSettings = false }
                )
            }
        }
        .onAppear {
            bridge.onOpenSettings = { showSettings = true }
        }
        .sheet(isPresented: $showSettings) {
            ServerManagerView(
                vault: $vault,
                canDismiss: vault.activeProfile != nil,
                onSaveVault: persistVault,
                onClose: { showSettings = false }
            )
            .preferredColorScheme(.dark)
        }
    }

    private func persistVault() {
        KeychainStore.saveVault(vault)
    }
}

private struct ServerManagerView: View {
    @Binding var vault: ServerVault
    let canDismiss: Bool
    let onSaveVault: () -> Void
    let onClose: () -> Void

    @State private var nameText: String = ""
    @State private var linkText: String = ""
    @State private var tokenText: String = ""
    @State private var errorMessage: String?
    @State private var showScanner = false

    var body: some View {
        NavigationStack {
            Form {
                if !vault.profiles.isEmpty {
                    Section("Servidores salvos (Keychain)") {
                        ForEach(vault.profiles) { profile in
                            Button {
                                vault.select(profile.id)
                                onSaveVault()
                                onClose()
                            } label: {
                                HStack {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(profile.name)
                                            .foregroundStyle(.white)
                                            .fontWeight(.medium)
                                        Text(profile.baseURL)
                                            .font(.caption.monospaced())
                                            .foregroundStyle(.secondary)
                                    }
                                    Spacer()
                                    if vault.activeProfile?.id == profile.id {
                                        Image(systemName: "checkmark.circle.fill")
                                            .foregroundStyle(.green)
                                    }
                                }
                            }
                        }
                        .onDelete { offsets in
                            for index in offsets {
                                let id = vault.profiles[index].id
                                vault.remove(id: id)
                            }
                            onSaveVault()
                        }
                    }
                }

                Section {
                    Button {
                        showScanner = true
                    } label: {
                        Label("Escanear QR Code do Mac", systemImage: "qrcode.viewfinder")
                            .frame(maxWidth: .infinity)
                    }
                } header: {
                    Text(vault.profiles.isEmpty ? "Conectar primeiro servidor" : "Adicionar novo servidor")
                }

                Section {
                    TextField("Nome (ex.: Mac Casa, Trabalho, VPS)", text: $nameText)
                        .autocorrectionDisabled()

                    TextField("http://100.x.x.x:7681/#t=...", text: $linkText)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .font(.system(.body, design: .monospaced))

                    SecureField("Token (opcional se já estiver no link)", text: $tokenText)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .font(.system(.body, design: .monospaced))
                } footer: {
                    Text("Rode `npm run qr` no Mac e escaneie o QR Code ou cole o link completo. Todos os tokens ficam criptografados no Keychain do iPad.")
                }

                if let errorMessage {
                    Section {
                        Text(errorMessage)
                            .foregroundStyle(.red)
                    }
                }

                Section {
                    Button("Salvar e conectar") {
                        addServer()
                    }
                    .frame(maxWidth: .infinity)
                    .fontWeight(.semibold)
                }

                if !vault.profiles.isEmpty {
                    Section {
                        Button("Limpar todos os servidores do Keychain", role: .destructive) {
                            vault = ServerVault()
                            KeychainStore.clearVault()
                        }
                        .frame(maxWidth: .infinity)
                    }
                }
            }
            .navigationTitle("termpad")
            .toolbar {
                if canDismiss {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Fechar") { onClose() }
                    }
                }
            }
            .sheet(isPresented: $showScanner) {
                QRScannerSheet { scanned in
                    linkText = scanned
                    tokenText = ""
                    addServer()
                }
                .preferredColorScheme(.dark)
            }
        }
    }

    private func addServer() {
        guard let profile = ServerProfile.parse(
            name: nameText,
            rawLink: linkText,
            manualToken: tokenText
        ) else {
            errorMessage = "Link ou token inválido. Cole o link completo com #t=TOKEN."
            return
        }
        errorMessage = nil
        vault.upsert(profile, activate: true)
        onSaveVault()
        nameText = ""
        linkText = ""
        tokenText = ""
        onClose()
    }
}
