import SwiftUI

struct ContentView: View {
    @ObservedObject var bridge: TerminalBridge
    @Binding var showSettings: Bool
    @Environment(\.scenePhase) private var scenePhase
    @State private var onlineSystems: Set<UUID> = []
    @State private var displayedID: UUID?
    @State private var systemMessage: String?
    @State private var pendingSystem: SwitchSystem?
    @State private var switchSource: UUID?


    @State private var vault: ServerVault = KeychainStore.loadVault()
    @State private var outdatedMessage: String?
    /// Servidor cujo token o Mac recusou (401), para oferecer escanear de novo ou remover.
    @State private var rejectedProfile: ServerProfile?
    /// Aviso de que a assinatura do app (conta gratuita, 7 dias) vence em até 1 dia.
    @State private var expiryMessage: String?
    /// Resultado depois de tocar em "Reinstalar agora".
    @State private var redeployMessage: String?
    /// Última falha de reinstalação já avisada; persistida para não repetir o alerta a cada abertura.
    @AppStorage("termpad.lastWarnedRedeployFailure") private var warnedRedeployFailureKey: String = ""
    /// Última reinstalação concluída já contada ao usuário.
    @AppStorage("termpad.lastToldRedeploySuccess") private var toldRedeploySuccessKey: String = ""
    /// O Keychain recusou gravar a lista de servidores.
    @State private var vaultSaveFailed = false
    /// Evita repetir o aviso para o mesmo servidor e versão enquanto o app estiver aberto.
    @State private var warnedVersionKey: String?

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
                        // Item 17: servidor desligado não prende o app; os outros salvos ficam a um toque.
                        if !vault.otherProfiles.isEmpty {
                            Divider()
                            Text("Ou conecte a outro servidor salvo:")
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                            ForEach(vault.otherProfiles.prefix(4)) { other in
                                Button {
                                    vault.select(other.id)
                                    persistVault()
                                } label: {
                                    Text("\(other.name) · \(other.hostAndPortLabel)")
                                        .lineLimit(1)
                                        .truncationMode(.middle)
                                        .frame(maxWidth: .infinity)
                                }
                                .buttonStyle(.bordered)
                            }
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
                    versionText: versionText,
                    onSaveVault: persistVault,
                    onClose: { showSettings = false }
                )
            }
        }
        .onAppear {
            bridge.onOpenSettings = { showSettings = true }
            bridge.onRedeploy = { Task { await requestRedeploy() } }
            bridge.onPageToken = { token in Task { await adoptPageToken(token) } }
            bridge.onSwitchSystem = { system in requestSystem(system) }
            bridge.onDisplayed = { url in
                displayedID = vault.activeProfile.flatMap { $0.launchURL == url ? $0.id : nil }
                if let id = displayedID, vault.confirmUse(id) { persistVault() }
                publishSystems()
            }
            checkAppExpiry()
        }
        .task(id: scenePhase == .active && !showSettings) {
            guard scenePhase == .active, !showSettings else {
                onlineSystems = []; publishSystems(); return
            }
            await pollSystems()
        }
        .alert("Trocar de sistema?", isPresented: Binding(
            get: { pendingSystem != nil }, set: { if !$0 { pendingSystem = nil } }
        )) {
            Button("Trocar e recarregar", role: .destructive) {
                guard scenePhase == .active, displayedID == switchSource,
                      let system = pendingSystem, switchSource == vault.activeProfile?.id,
                      let target = vault.target(for: system), onlineSystems.contains(target.id) else {
                    pendingSystem = nil; return
                }
                pendingSystem = nil
                bridge.beginSwitch()
                displayedID = nil
                vault.select(target.id)
                persistVault()
            }
            Button("Cancelar", role: .cancel) { pendingSystem = nil }
        } message: {
            Text("A página vai recarregar. Texto ainda não enviado, edições e colagens abertas podem se perder. Termine ou copie antes de trocar. Os programas continuam no servidor de origem.")
        }
        .alert("Sistemas", isPresented: Binding(
            get: { systemMessage != nil }, set: { if !$0 { systemMessage = nil } }
        )) { Button("OK", role: .cancel) { systemMessage = nil } }
        message: { Text(systemMessage ?? "") }
        .task(id: vault.activeProfile.map { "\($0.baseURL)|\($0.token)" }) {
            await checkServerVersion()
        }
        .alert(
            "App desatualizado",
            isPresented: Binding(
                get: { outdatedMessage != nil },
                set: { if !$0 { outdatedMessage = nil } }
            )
        ) {
            Button("Entendi", role: .cancel) { outdatedMessage = nil }
        } message: {
            Text(outdatedMessage ?? "")
        }
        .alert(
            "O app vence em breve",
            isPresented: Binding(
                get: { expiryMessage != nil },
                set: { if !$0 { expiryMessage = nil } }
            )
        ) {
            if activeSystem == .mac {
                Button("Reinstalar agora") {
                    expiryMessage = nil
                    Task { await requestRedeploy() }
                }
                Button("Depois", role: .cancel) { expiryMessage = nil }
            } else {
                Button("Servidores") {
                    expiryMessage = nil
                    showSettings = true
                }
                Button("Entendi", role: .cancel) { expiryMessage = nil }
            }
        } message: {
            Text(expiryMessage ?? "")
        }
        .alert(
            "Reinstalação do app",
            isPresented: Binding(
                get: { redeployMessage != nil },
                set: { if !$0 { redeployMessage = nil } }
            )
        ) {
            Button("OK", role: .cancel) { redeployMessage = nil }
        } message: {
            Text(redeployMessage ?? "")
        }
        .alert(
            "Token recusado pelo \(rejectedProfile?.system.noun ?? "servidor")",
            isPresented: Binding(
                get: { rejectedProfile != nil },
                set: { if !$0 { rejectedProfile = nil } }
            ),
            presenting: rejectedProfile
        ) { profile in
            Button("Escanear QR novo") {
                rejectedProfile = nil
                showSettings = true
            }
            Button("Remover este servidor", role: .destructive) {
                vault.remove(id: profile.id)
                persistVault()
                rejectedProfile = nil
            }
            Button("Agora não", role: .cancel) { rejectedProfile = nil }
        } message: { profile in
            Text("O \(profile.system.noun) não aceita mais o token salvo de \(profile.name) (por exemplo, depois de `\(profile.system.rotateTokenCommand)`). Escaneie o QR novo para substituir o token, ou remova este servidor.")
        }
        .alert("Não consegui salvar os servidores", isPresented: $vaultSaveFailed) {
            Button("OK", role: .cancel) {}
        } message: {
            Text("O iPad recusou gravar a lista no Keychain. A mudança vale só até fechar o app. Reinicie o iPad e tente de novo.")
        }
        .sheet(isPresented: $showSettings) {
            ServerManagerView(
                vault: $vault,
                canDismiss: vault.activeProfile != nil,
                versionText: versionText,
                onSaveVault: persistVault,
                onClose: { showSettings = false }
            )
            .preferredColorScheme(.dark)
        }
    }

    private func publishSystems() {
        bridge.switchStates = vault.switchStates(online: onlineSystems, displayedID: displayedID)
        bridge.publishSystems()
    }

    private func requestSystem(_ system: SwitchSystem) {
        guard scenePhase == .active, !showSettings, !bridge.switching,
              displayedID == vault.activeProfile?.id else { return }
        if let shown = vault.profiles.first(where: { $0.id == displayedID }),
           SwitchSystem.from(platform: shown.platform) == system { return }
        guard let target = vault.target(for: system) else {
            systemMessage = "Ainda não há servidor desse sistema salvo."; return
        }
        guard onlineSystems.contains(target.id) else {
            systemMessage = "Esse servidor não está respondendo ou recusou o acesso."; return
        }
        switchSource = vault.activeProfile?.id
        pendingSystem = system
    }

    /// Um pedido por vez, só à frente; cancela ao sair. Sem cookies, cache nem redirecionamento.
    private func pollSystems() async {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 6
        config.timeoutIntervalForResource = 6
        let session = URLSession(configuration: config, delegate: SystemProbeDelegate(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        while !Task.isCancelled {
            for profile in vault.profiles {
                guard !Task.isCancelled else { return }
                guard let url = ConnectionConfig.versionURL(baseURL: profile.baseURL) else { continue }
                var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 6)
                request.setValue("Bearer \(profile.token)", forHTTPHeaderField: "Authorization")
                let response = (try? await session.data(for: request))?.1 as? HTTPURLResponse
                guard !Task.isCancelled else { return }
                guard vault.profiles.contains(where: { $0.id == profile.id && $0.token == profile.token }) else { continue }
                if response?.statusCode == 200 {
                    onlineSystems.insert(profile.id)
                    if vault.setPlatform(response?.value(forHTTPHeaderField: "X-Termpad-Platform"), for: profile.id) { persistVault() }
                    if profile.id == displayedID, vault.confirmUse(profile.id) { persistVault() }
                } else { onlineSystems.remove(profile.id) }
                publishSystems()
            }
            do { try await Task.sleep(for: .seconds(30)) } catch { return }
        }
    }

    private var activeSystem: HostSystem {
        vault.activeProfile?.system ?? .mac
    }

    private func persistVault() {
        if !KeychainStore.saveVault(vault) { vaultSaveFailed = true }
    }

    /// Lê a validade da assinatura embutida no app; avisa 1 dia antes e agenda o lembrete.
    private func checkAppExpiry() {
        guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
              let data = try? Data(contentsOf: url),
              let expiry = ConnectionConfig.provisionExpiry(fromProfileData: data)
        else { return }
        if let reminder = ConnectionConfig.expiryReminderDate(expiry: expiry) {
            NotificationManager.shared.scheduleExpiryReminder(
                at: reminder,
                body: ConnectionConfig.expiryReminderBody(system: activeSystem)
            )
        }
        if let message = ConnectionConfig.expiryWarning(expiry: expiry, system: activeSystem) {
            expiryMessage = message
        }
    }

    /// Pede ao Mac (rota autenticada) para rodar `npm run ios:deploy`.
    private func requestRedeploy() async {
        guard let profile = vault.activeProfile,
              let url = ConnectionConfig.redeployURL(baseURL: profile.baseURL)
        else {
            redeployMessage = ConnectionConfig.redeployResultMessage(httpStatus: nil)
            return
        }
        // Linux não tem Xcode: nem pergunta, já explica que é pelo Mac.
        guard profile.system == .mac else {
            redeployMessage = ConnectionConfig.redeployResultMessage(httpStatus: nil, system: profile.system)
            return
        }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
        request.httpMethod = "POST"
        request.setValue("Bearer \(profile.token)", forHTTPHeaderField: "Authorization")
        let status = (try? await URLSession.shared.data(for: request))
            .flatMap { ($0.1 as? HTTPURLResponse)?.statusCode }
        redeployMessage = ConnectionConfig.redeployResultMessage(httpStatus: status)
    }

    private var appVersion: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
    }

    private var versionText: String {
        ConnectionConfig.versionLabel(appVersion: appVersion, serverVersion: bridge.serverVersion, system: activeSystem)
    }

    /// Pergunta a versão ao Mac (rota autenticada). Também detecta token revogado (401):
    /// nesse caso oferece escanear o QR novo ou remover o servidor — nunca apaga sozinho.
    /// Falhas de rede são ignoradas: a conexão do terminal já mostra os próprios erros.
    private func checkServerVersion() async {
        bridge.serverVersion = nil
        guard let profile = vault.activeProfile,
              let url = ConnectionConfig.versionURL(baseURL: profile.baseURL)
        else { return }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8)
        request.setValue("Bearer \(profile.token)", forHTTPHeaderField: "Authorization")
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              let http = response as? HTTPURLResponse
        else { return }
        switch ConnectionConfig.tokenStatus(httpStatus: http.statusCode) {
        case .rejected:
            if vault.activeProfile?.id == profile.id, vault.activeProfile?.token == profile.token {
                rejectedProfile = profile
            }
        case .unknown:
            return
        case .valid:
            // Token aceito: apaga entradas antigas do mesmo Mac (tokens de antes do token:rotate).
            let pruned = vault.activeProfile?.id == profile.id && vault.pruneOthers(forServerOf: profile.id)
            let platform = http.value(forHTTPHeaderField: "X-Termpad-Platform")
            let learned = vault.setPlatform(platform, for: profile.id)
            if pruned || learned { persistVault() }
            let system = HostSystem.from(platform: HostSystem.cleanPlatform(platform))
            guard let body = try? JSONDecoder().decode(ServerVersionResponse.self, from: data) else { return }
            bridge.serverVersion = body.version
            let key = "\(profile.baseURL)|\(body.version)"
            if key != warnedVersionKey,
               let message = ConnectionConfig.outdatedAppMessage(appVersion: appVersion, serverVersion: body.version, system: system) {
                warnedVersionKey = key
                outdatedMessage = message
            }
            if system == .mac { await checkLastRedeployStatus(profile: profile) }
        }
    }

    /// Item 8b: a página aceitou um token novo (tela de acesso ou link `#p=`). Confere no Mac
    /// (GET /api/version com ele = 200) e só então troca o token do servidor ativo no Keychain,
    /// sem recarregar a página (ela já usa o token novo). Recusado ou sem resposta = nada muda.
    private func adoptPageToken(_ token: String) async {
        guard let profile = vault.activeProfile, profile.token != token,
              let url = ConnectionConfig.versionURL(baseURL: profile.baseURL)
        else { return }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8)
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        guard let (_, response) = try? await URLSession.shared.data(for: request),
              let http = response as? HTTPURLResponse,
              ConnectionConfig.tokenStatus(httpStatus: http.statusCode) == .valid,
              vault.activeProfile?.id == profile.id
        else { return }
        var updated = profile
        updated.token = token
        bridge.adoptedURL = updated.launchURL
        rejectedProfile = nil
        vault.upsert(updated, activate: true)
        persistVault()
    }

    /// Verifica se a última reinstalação falhou no Mac e avisa o usuário ao reabrir o app.
    private func checkLastRedeployStatus(profile: ServerProfile) async {
        guard let url = ConnectionConfig.redeployStatusURL(baseURL: profile.baseURL) else { return }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8)
        request.setValue("Bearer \(profile.token)", forHTTPHeaderField: "Authorization")
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              let http = response as? HTTPURLResponse,
              http.statusCode == 200,
              let st = try? JSONDecoder().decode(RedeployStatusResponse.self, from: data)
        else { return }
        if let done = ConnectionConfig.redeploySuccessMessage(state: st.state, message: st.message, finishedAt: st.finishedAt) {
            let key = "\(profile.baseURL)|\(st.finishedAt ?? "")"
            if key != toldRedeploySuccessKey {
                toldRedeploySuccessKey = key
                if redeployMessage == nil { redeployMessage = done }
            }
            return
        }
        guard let msg = ConnectionConfig.redeployFailureMessage(state: st.state, exitCode: st.exitCode, tail: st.tail)
        else { return }
        let failKey = ConnectionConfig.redeployFailureKey(baseURL: profile.baseURL, finishedAt: st.finishedAt)
        guard failKey != warnedRedeployFailureKey else { return }
        warnedRedeployFailureKey = failKey
        if redeployMessage == nil {
            redeployMessage = msg
        }
    }
}

private struct ServerVersionResponse: Decodable {
    let version: String
}

private struct RedeployStatusResponse: Decodable {
    let state: String
    let finishedAt: String?
    let exitCode: Int?
    let tail: String
    let message: String?
}

private struct ServerManagerView: View {
    @Binding var vault: ServerVault
    let canDismiss: Bool
    let versionText: String
    let onSaveVault: () -> Void
    let onClose: () -> Void

    @State private var nameText: String = ""
    @State private var linkText: String = ""
    @State private var tokenText: String = ""
    @State private var errorMessage: String?
    @State private var showScanner = false
    @State private var scannedQRProfile: ServerProfile? = nil
    @State private var pendingQRProfile: ServerProfile? = nil
    /// Código de pareamento do QR novo (#p=, uso único, 3 min); trocado pelo token depois do "Conectar".
    @State private var scannedPairCode: String? = nil
    @State private var pendingPairCode: String? = nil
    /// Item 17: apagar sempre pede confirmação (já houve servidor apagado por engano).
    @State private var pendingDelete: ServerProfile?
    @State private var confirmClear = false
    @State private var reachability: [UUID: ConnectionConfig.Reachability] = [:]

    var body: some View {
        NavigationStack {
            Form {
                if !vault.profiles.isEmpty {
                    Section("Servidores salvos (Keychain)") {
                        ForEach(vault.profiles) { profile in
                            HStack(spacing: 12) {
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
                                            Text(reachability[profile.id]?.label ?? "conferindo…")
                                                .font(.caption)
                                                .foregroundStyle(reachColor(reachability[profile.id]))
                                        }
                                        Spacer()
                                        if vault.activeProfile?.id == profile.id {
                                            Image(systemName: "checkmark.circle.fill")
                                                .foregroundStyle(.green)
                                        }
                                    }
                                    .contentShape(Rectangle())
                                }
                                // Dois botões na mesma linha: sem este estilo, um toque aciona os dois.
                                .buttonStyle(.borderless)
                                Button {
                                    pendingDelete = profile
                                } label: {
                                    Image(systemName: "trash")
                                        .foregroundStyle(.red)
                                        .frame(width: 44, height: 44)
                                }
                                .buttonStyle(.borderless)
                                .accessibilityLabel("Apagar \(profile.name)")
                            }
                            .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                                Button("Apagar") { pendingDelete = profile }
                                    .tint(.red)
                            }
                        }
                    }
                }

                Section {
                    Button {
                        showScanner = true
                    } label: {
                        Label("Escanear QR Code do Mac ou servidor", systemImage: "qrcode.viewfinder")
                            .frame(maxWidth: .infinity)
                    }
                } header: {
                    Text(vault.profiles.isEmpty ? "Conectar primeiro servidor" : "Adicionar novo servidor")
                }

                Section {
                    TextField("Nome (ex.: Mac Casa, Linux, Trabalho)", text: $nameText)
                        .autocorrectionDisabled()

                    TextField("https://seu-mac.ts.net/#p=... ou #t=...", text: $linkText)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .font(.system(.body, design: .monospaced))

                    SecureField("Token (opcional se já estiver no link)", text: $tokenText)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .font(.system(.body, design: .monospaced))
                } footer: {
                    Text("Rode `npm run qr` no Mac ou servidor (no Linux instalado pelo pacote, `termpad qr`) e escaneie o QR Code ou cole o link completo. Todos os tokens ficam criptografados no Keychain do iPad.")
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
                            confirmClear = true
                        }
                        .frame(maxWidth: .infinity)
                    }
                }

                Section {
                    Text(versionText)
                        .font(.caption.monospaced())
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity)
                }
                .listRowBackground(Color.clear)
            }
            .navigationTitle("termpad")
            .task(id: vault.profiles.map(\.id)) { await checkReachability() }
            .alert(
                "Apagar este servidor?",
                isPresented: Binding(get: { pendingDelete != nil }, set: { if !$0 { pendingDelete = nil } }),
                presenting: pendingDelete
            ) { profile in
                Button("Apagar", role: .destructive) {
                    vault.remove(id: profile.id)
                    onSaveVault()
                    pendingDelete = nil
                }
                Button("Cancelar", role: .cancel) { pendingDelete = nil }
            } message: { profile in
                Text("\(profile.name) (\(profile.hostAndPortLabel)) sai da lista. Para voltar, será preciso escanear o QR de novo.")
            }
            .alert("Apagar todos os servidores?", isPresented: $confirmClear) {
                Button("Apagar todos", role: .destructive) {
                    vault = ServerVault()
                    KeychainStore.clearVault()
                }
                Button("Cancelar", role: .cancel) {}
            } message: {
                Text("Será preciso escanear o QR de cada Mac ou servidor de novo.")
            }
            .toolbar {
                if canDismiss {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Fechar") { onClose() }
                    }
                }
            }
            .sheet(isPresented: $showScanner, onDismiss: {
                if let scanned = scannedQRProfile {
                    scannedQRProfile = nil
                    pendingPairCode = scannedPairCode
                    scannedPairCode = nil
                    pendingQRProfile = scanned
                }
            }) {
                QRScannerSheet { scanned in
                    // QR antigo (#t=, com o token) ou novo (#p=, código de uso único trocado depois do "Conectar").
                    switch AddServerInput.classify(name: nameText, rawLink: scanned) {
                    case .token(let parsed):
                        errorMessage = nil
                        scannedPairCode = nil
                        scannedQRProfile = parsed
                    case .pairing(let profile, let code):
                        errorMessage = nil
                        scannedPairCode = code
                        scannedQRProfile = profile
                    case nil:
                        errorMessage = ConnectionConfig.invalidQRCodeMessage
                    }
                }
                .preferredColorScheme(.dark)
            }
            .alert(
                "Conectar ao servidor?",
                isPresented: Binding(
                    get: { pendingQRProfile != nil },
                    set: { if !$0 { pendingQRProfile = nil } }
                ),
                presenting: pendingQRProfile
            ) { profile in
                Button("Conectar") {
                    let code = pendingPairCode
                    pendingQRProfile = nil
                    pendingPairCode = nil
                    if let code {
                        Task { await redeemPairingAndSave(profile, code: code) }
                    } else {
                        saveAndActivate(profile)
                    }
                }
                Button("Cancelar", role: .cancel) {
                    pendingQRProfile = nil
                    pendingPairCode = nil
                }
            } message: { profile in
                switch profile.hostClassification {
                case .tailscale:
                    Text("Servidor Tailscale: \(profile.hostAndPortLabel).\nDeseja salvar no Keychain e conectar?")
                case .tailscaleName:
                    Text("Endereço Tailscale: \(profile.hostAndPortLabel).\nConfirme que este é o nome do SEU Mac ou servidor na sua tailnet (endereços .ts.net também podem ser publicados via Funnel).")
                case .privateNetwork:
                    Text("Rede local: \(profile.hostAndPortLabel).\nConfirme que este é o seu Mac ou servidor antes de conectar.")
                case .publicHost:
                    Text("⚠️ ATENÇÃO: \(profile.hostAndPortLabel) NÃO é Tailscale nem rede privada. Tudo o que você digitar no terminal será enviado a este host. Só conecte se você confia nele.")
                }
            }
        }
    }

    private func reachColor(_ state: ConnectionConfig.Reachability?) -> Color {
        switch state {
        case .online: return .green
        case .refused: return .orange
        case .offline: return .red
        case nil: return .secondary
        }
    }

    /// Pergunta a todos ao mesmo tempo quem está no ar (o token só vai ao servidor dele).
    private func checkReachability() async {
        await withTaskGroup(of: (UUID, ConnectionConfig.Reachability).self) { group in
            for profile in vault.profiles {
                group.addTask {
                    guard let url = ConnectionConfig.versionURL(baseURL: profile.baseURL) else { return (profile.id, .offline) }
                    var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 6)
                    request.setValue("Bearer \(profile.token)", forHTTPHeaderField: "Authorization")
                    let status = (try? await URLSession.shared.data(for: request)).flatMap { ($0.1 as? HTTPURLResponse)?.statusCode }
                    return (profile.id, ConnectionConfig.Reachability.from(httpStatus: status))
                }
            }
            for await (id, state) in group { reachability[id] = state }
        }
    }

    private func addServer() {
        switch AddServerInput.classify(name: nameText, rawLink: linkText, manualToken: tokenText) {
        case .token(let profile):
            saveAndActivate(profile)
        case .pairing(let profile, let code):
            // Link do QR novo (#p=) colado: o mesmo aviso de host do scanner antes de trocar o código.
            errorMessage = nil
            pendingPairCode = code
            pendingQRProfile = profile
        case nil:
            errorMessage = ConnectionConfig.invalidLinkMessage
        }
    }

    /// Troca o código de uso único do QR pelo token do Mac e salva o servidor no Keychain.
    private func redeemPairingAndSave(_ profile: ServerProfile, code: String) async {
        let knownSystem = vault.profiles.first(where: { $0.baseURL == profile.baseURL })?.system
        guard let url = ConnectionConfig.pairURL(baseURL: profile.baseURL) else {
            errorMessage = ConnectionConfig.pairFailureMessage(httpStatus: nil, system: knownSystem)
            return
        }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONEncoder().encode(["code": code])
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              let http = response as? HTTPURLResponse
        else {
            errorMessage = ConnectionConfig.pairFailureMessage(httpStatus: nil, system: knownSystem)
            return
        }
        guard http.statusCode == 200, let token = ConnectionConfig.tokenFromPairResponse(data) else {
            errorMessage = ConnectionConfig.pairFailureMessage(httpStatus: http.statusCode, system: knownSystem)
            return
        }
        var paired = profile
        paired.token = token
        saveAndActivate(paired)
    }

    private func saveAndActivate(_ profile: ServerProfile) {
        errorMessage = nil
        vault.upsert(profile, activate: true)
        onSaveVault()
        nameText = ""
        linkText = ""
        tokenText = ""
        onClose()
    }
}

/// Não entrega Authorization a destinos de redirecionamento.
private final class SystemProbeDelegate: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
}
