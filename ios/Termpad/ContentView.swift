import SwiftUI

struct ContentView: View {
    @ObservedObject var pages: LivePages
    /// Ponte da página que está na tela.
    private var bridge: TerminalBridge { pages.front }
    @Binding var showSettings: Bool
    @Environment(\.scenePhase) private var scenePhase
    @State private var onlineSystems: Set<UUID> = []
    @State private var displayedID: UUID?
    @State private var systemMessage: String?
    @State private var pendingSystem: SwitchSystem?
    @State private var switchSource: UUID?
    @State private var activityEpoch = UUID()
    @State private var systemsForeground = false
    @State private var checkingSystem: SwitchSystem?
    @State private var touchProbeTask: Task<Void, Never>?
    /// Computador pedido por um aviso (termpad://), até a tela estar pronta para trocar.
    @State private var linkTarget: (id: UUID, at: Date)?
    /// Troca pedida por um aviso que espera a confirmação de fechar uma página.
    @State private var pendingLink: ServerProfile?
    @StateObject private var systemProber = SystemProber()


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

            if let active = vault.activeProfile, active.launchURL != nil {
                ForEach(pages.ids, id: \.self) { id in
                    if let page = pages.bridge(id), let url = vault.profiles.first(where: { $0.id == id })?.launchURL {
                        TerminalWebView(url: url, bridge: page, isFront: id == pages.live.shown)
                            .ignoresSafeArea()
                            .allowsHitTesting(id == pages.live.shown && !page.previewShown)
                            .accessibilityHidden(page.previewShown)
                        if let request = page.preview {
                            let visible = page.previewShown && id == pages.live.shown
                            PreviewView(request: request, serverBaseURL: url.absoluteString, bridge: page)
                                .opacity(visible ? 1 : 0)
                                .allowsHitTesting(visible)
                                .accessibilityHidden(!visible)
                                .zIndex(1)
                        }
                    }
                }

                if let system = checkingSystem {
                    HStack {
                        ProgressView().tint(.white)
                        Text("Verificando \(system.rawValue == "mac" ? "Mac" : system.rawValue == "linux" ? "Linux" : "Windows")…")
                    }
                    .padding(16)
                    .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 12))
                    .accessibilityAddTraits(.updatesFrequently)
                }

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
            pages.onCreate = connect
            // Ainda sem página: o menu Ajuda continua respondendo.
            if pages.live.shown == nil { pages.front.onRedeploy = { Task { await requestRedeploy() } } }
            syncPages()
            checkAppExpiry()
        }
        .onOpenURL { url in
            guard !showSettings, let target = AvisosSetup.profile(for: url, in: vault.profiles) else { return }
            linkTarget = (target.id, Date())
            openLinked()
        }
        // Escolha na lista, QR novo ou servidor apagado: as páginas acompanham o cofre.
        .onChange(of: vault) { syncPages() }
        .task(id: scenePhase == .active && !showSettings) {
            guard scenePhase == .active, !showSettings else {
                systemsForeground = false
                cancelSystemRequests(); return
            }
            systemsForeground = true
            publishSystems()
            openLinked()
            await pollSystems()
        }
        .alert("Trocar de sistema?", isPresented: Binding(
            get: { pendingSystem != nil || pendingLink != nil }, set: { if !$0 { pendingSystem = nil; pendingLink = nil } }
        )) {
            Button("Trocar e fechar", role: .destructive) {
                if let target = pendingLink {
                    pendingLink = nil
                    guard scenePhase == .active, displayedID == switchSource else { return }
                    touchProbeTask = Task { await finishLink(target, confirmed: true) }
                    return
                }
                guard scenePhase == .active, displayedID == switchSource,
                      let system = pendingSystem, switchSource == vault.activeProfile?.id,
                      let target = vault.target(for: system), onlineSystems.contains(target.id) else {
                    pendingSystem = nil; return
                }
                pendingSystem = nil
                touchProbeTask = Task { await finishSystemSwitch(system, confirmed: true) }
            }
            Button("Cancelar", role: .cancel) { pendingSystem = nil; pendingLink = nil }
        } message: {
            Text("Só cabem dois sistemas abertos: a página do que está escondido vai fechar. Texto ainda não enviado, edições e colagens abertas podem se perder. Termine ou copie antes de trocar. Caracteres em composição ou aguardando envio também podem ser descartados. Os programas e o texto já enviado continuam no servidor de origem.")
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

    /// Liga os avisos de uma página nova ao app.
    private func connect(_ id: UUID, _ bridge: TerminalBridge) {
        bridge.onOpenSettings = { showSettings = true }
        bridge.onRedeploy = { Task { await requestRedeploy() } }
        bridge.onPageToken = { token in Task { await adoptPageToken(token) } }
        bridge.onSwitchSystem = { system in requestSystem(SystemSwitchRequest(system: system, hasUnsaved: true)) }
        bridge.onSystemRequest = { request in requestSystem(request) }
        bridge.onDisplayed = { url in
            if url != nil { onlineSystems = SystemSwitchRules.onlineAfter(onlineSystems, loaded: id, result: nil) }
            // Página de trás carregando ou caindo não mexe no que está na tela.
            guard pages.live.shown == id else { publishSystems(); return }
            cancelSystemRequests()
            syncDisplayed()
        }
    }

    /// Põe na tela a página do servidor ativo. Se ela já está viva, só aparece: não recarrega.
    private func syncPages() {
        pages.keep(Set(vault.profiles.map(\.id)))
        if let active = vault.activeProfile, pages.live.shown != active.id {
            cancelSystemRequests()
            pages.show(active.id, sameSystem: vault.sameSystem(as: active.id))
        }
        syncDisplayed()
    }

    private func syncDisplayed() {
        let shown = bridge.displayedURL
        displayedID = vault.activeProfile.flatMap { shown != nil && $0.launchURL == shown && $0.id == pages.live.shown ? $0.id : nil }
        if let id = displayedID, vault.confirmUse(id) { persistVault() }
        publishSystems()
        preloadOther()
        openLinked()
    }

    /// Com a página da tela pronta, abre por trás a do outro sistema que já respondeu.
    private func preloadOther() {
        guard systemsForeground, let shown = displayedID,
              let other = vault.preloadCandidate(online: onlineSystems, shown: shown) else { return }
        pages.preload(other.id, sameSystem: vault.sameSystem(as: other.id))
    }

    private func publishSystems() {
        bridge.switchStates = vault.switchStates(online: onlineSystems, displayedID: displayedID)
        bridge.publishSystems()
    }

    private func cancelSystemRequests() {
        activityEpoch = UUID()
        touchProbeTask?.cancel()
        systemProber.cancel()
        checkingSystem = nil
        pendingSystem = nil
        pendingLink = nil
    }

    private func contextIsCurrent(source: UUID?, epoch: UUID) -> Bool {
        SystemSwitchRules.isCurrent(source: source, currentSource: vault.activeProfile?.id,
            epoch: epoch, currentEpoch: activityEpoch,
            foreground: systemsForeground && !showSettings && displayedID == source)
    }

    private func requestSystem(_ request: SystemSwitchRequest) {
        guard systemsForeground, !showSettings, !bridge.switching,
              displayedID == vault.activeProfile?.id else { return }
        let target = vault.target(for: request.system)
        let shownSystem = vault.activeProfile.flatMap { SwitchSystem.from(platform: $0.platform) }
        let action = SystemSwitchRules.request(sameSystem: shownSystem == request.system,
            saved: target != nil, online: target.map { onlineSystems.contains($0.id) } ?? false,
            hasUnsaved: false, checking: checkingSystem != nil || pendingSystem != nil)
        switch action {
        case .ignore: return
        case .missing: systemMessage = "Ainda não há servidor desse sistema salvo."
        case .probe:
            guard let target else { return }
            checkingSystem = request.system
            let source = displayedID, epoch = activityEpoch
            touchProbeTask = Task {
                let reply = await systemProber.check(target, priority: true)
                guard !Task.isCancelled, !reply.cancelled,
                      contextIsCurrent(source: source, epoch: epoch),
                      vault.target(for: request.system) == target else { return }
                checkingSystem = nil
                applySystemReply(reply, profile: target)
                let next = SystemSwitchRules.afterProbe(reply.status, current: true, hasUnsaved: false)
                resolveSystemAction(next, request: request)
            }
        default: resolveSystemAction(action, request: request)
        }
    }

    private func resolveSystemAction(_ action: SystemSwitchAction, request: SystemSwitchRequest) {
        switch action {
        case .switchNow:
            touchProbeTask = Task { await finishSystemSwitch(request.system, confirmed: false) }
        case .confirm:
            switchSource = displayedID
            pendingSystem = request.system
        case .offline: systemMessage = "Esse servidor não está respondendo."
        case .refused: systemMessage = "Esse servidor recusou o acesso; leia o QR de novo."
        default: break
        }
    }

    /// Página viva aparece na hora. Só quando outra precisa fechar para dar lugar é que ela é congelada e conferida.
    private func finishSystemSwitch(_ system: SwitchSystem, confirmed: Bool) async {
        let source = displayedID, epoch = activityEpoch
        guard let target = vault.target(for: system), onlineSystems.contains(target.id),
              contextIsCurrent(source: source, epoch: epoch), !bridge.switching else { return }
        await switchPage(to: target, confirmed: confirmed, source: source, epoch: epoch,
                         valid: { vault.target(for: system) == target }, ask: { pendingSystem = system })
    }

    private func switchPage(to target: ServerProfile, confirmed: Bool, source: UUID?, epoch: UUID,
                            valid: () -> Bool, ask: () -> Void) async {
        let victim = pages.victim(target.id, sameSystem: vault.sameSystem(as: target.id))
        // A marcação é do app: continua viva mesmo se a página do terminal dela já morreu.
        if let victim, victim.markPending, !confirmed {
            switchSource = source
            ask()
            return
        }
        if let victim, !victim.needsRevival {
            let latestRisk = await victim.prepareSystemSwitch(confirmed: confirmed)
            guard !Task.isCancelled, contextIsCurrent(source: source, epoch: epoch),
                  valid() else {
                victim.cancelPreparedSwitch(); return
            }
            let action = SystemSwitchRules.request(sameSystem: false, saved: true, online: true,
                hasUnsaved: confirmed ? false : latestRisk)
            if action == .confirm {
                victim.cancelPreparedSwitch()
                switchSource = source
                ask()
                return
            }
        }
        vault.select(target.id)
        persistVault()
        syncPages()
    }

    /// Aviso tocado no TP Avisos: mostra o computador dele, com as mesmas regras do toque nos botões dos sistemas.
    private func openLinked() {
        guard let link = linkTarget, systemsForeground, !showSettings else { return }
        // Pedido velho não troca a tela do nada.
        guard Date().timeIntervalSince(link.at) < 15, let target = vault.profiles.first(where: { $0.id == link.id }),
              vault.activeProfile?.id != target.id else { linkTarget = nil; return }
        if displayedID == nil {
            // App acabando de abrir: nada na tela para perder. Com outra página por fechar, espera a da frente ficar pronta.
            guard pages.victim(target.id, sameSystem: vault.sameSystem(as: target.id)) == nil else { return }
            linkTarget = nil
            vault.select(target.id)
            persistVault()
            syncPages()
            return
        }
        guard !bridge.switching, displayedID == vault.activeProfile?.id else { return }
        linkTarget = nil
        cancelSystemRequests()
        touchProbeTask = Task { await finishLink(target, confirmed: false) }
    }

    private func finishLink(_ target: ServerProfile, confirmed: Bool) async {
        let source = displayedID, epoch = activityEpoch
        if !onlineSystems.contains(target.id) {
            let reply = await systemProber.check(target, priority: true)
            guard !Task.isCancelled, !reply.cancelled, contextIsCurrent(source: source, epoch: epoch) else { return }
            applySystemReply(reply, profile: target)
            if reply.status == .offline { systemMessage = "Esse servidor não está respondendo."; return }
            if reply.status == .refused { systemMessage = "Esse servidor recusou o acesso; leia o QR de novo."; return }
        }
        guard contextIsCurrent(source: source, epoch: epoch), !bridge.switching,
              let current = vault.profiles.first(where: { $0.id == target.id }) else { return }
        await switchPage(to: current, confirmed: confirmed, source: source, epoch: epoch,
                         valid: { vault.profiles.contains(current) }, ask: { pendingLink = current })
    }

    private func applySystemReply(_ reply: SystemProbeReply, profile: ServerProfile) {
        guard !reply.cancelled, vault.profiles.contains(profile) else { return }
        onlineSystems = SystemSwitchRules.onlineAfter(onlineSystems, loaded: nil, result: (profile.id, reply.status))
        if reply.status == .online {
            if vault.setPlatform(reply.platform, for: profile.id) { persistVault() }
            if profile.id == displayedID, vault.confirmUse(profile.id) { persistVault() }
        }
        publishSystems()
        preloadOther()
    }

    /// Uma consulta por vez, compartilhada com o toque. Conserva o estado até nova resposta.
    private func pollSystems() async {
        while !Task.isCancelled {
            for profile in vault.systemProbeOrder() {
                guard !Task.isCancelled, systemsForeground, !showSettings else { return }
                if checkingSystem != nil { break }
                let epoch = activityEpoch
                let reply = await systemProber.check(profile)
                guard !Task.isCancelled, systemsForeground, !showSettings else { return }
                if epoch == activityEpoch { applySystemReply(reply, profile: profile) }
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
    @State private var avisosLines: [String] = []
    @State private var avisosBusy = false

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

                if !vault.profiles.isEmpty {
                    Section {
                        Button {
                            Task { await prepareAvisos { UIApplication.shared.open($0) } }
                        } label: {
                            Label(avisosBusy ? "Conectando…" : "Configurar avisos no Safari", systemImage: "bell.badge")
                        }
                        Button {
                            Task {
                                await prepareAvisos {
                                    UIPasteboard.general.setItems([["public.utf8-plain-text": $0.absoluteString]], options: [.expirationDate: Date().addingTimeInterval(180)])
                                    avisosLines.append("Link copiado. Vale 3 minutos.")
                                }
                            }
                        } label: {
                            Label("Copiar link dos avisos", systemImage: "doc.on.doc")
                        }
                        ForEach(avisosLines, id: \.self) { Text($0).font(.caption).foregroundStyle(.secondary) }
                    } header: {
                        Text("Avisos com o iPad bloqueado")
                    } footer: {
                        Text("Cria um ícone só, o TP Avisos, para todos os servidores salvos. Se o navegador padrão não for o Safari, copie o link e cole no Safari. Para um servidor novo, copie o link e cole em Adicionar computador, dentro do TP Avisos.")
                    }
                    .disabled(avisosBusy)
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

    /// Pede um código de avisos a cada servidor, todos ao mesmo tempo (o token só vai ao servidor dele), e entrega um link só.
    private func prepareAvisos(_ use: (URL) -> Void) async {
        guard !avisosBusy else { return }
        avisosBusy = true
        defer { avisosBusy = false }
        avisosLines = []
        let profiles = AvisosSetup.ordered(vault.profiles, activeID: vault.activeProfile?.id)
        var replies: [UUID: (status: Int?, code: String?)] = [:]
        await withTaskGroup(of: (UUID, Int?, String?).self) { group in
            for profile in profiles {
                guard let url = AvisosSetup.codeURL(baseURL: profile.baseURL) else { continue }
                group.addTask {
                    var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 6)
                    request.httpMethod = "POST"
                    request.setValue("Bearer \(profile.token)", forHTTPHeaderField: "Authorization")
                    let reply = try? await URLSession.shared.data(for: request, delegate: SystemProbeDelegate())
                    let status = (reply?.1 as? HTTPURLResponse)?.statusCode
                    return (profile.id, status, status == 201 ? reply.flatMap { AvisosSetup.code(from: $0.0) } : nil)
                }
            }
            for await (id, status, code) in group { replies[id] = (status, code) }
        }
        var invites: [AvisosSetup.Invite] = []
        for profile in profiles {
            let reply = replies[profile.id]
            if let code = reply?.code { invites.append(.init(baseURL: profile.baseURL, code: code)) }
            let problem = AvisosSetup.problem(baseURL: profile.baseURL, httpStatus: reply?.status, hasCode: reply?.code != nil)
            avisosLines.append("\(profile.name): \(problem ?? "pronto")")
        }
        guard let link = AvisosSetup.link(invites) else {
            avisosLines.append("Nenhum servidor pôde ser conectado agora.")
            return
        }
        use(link)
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

private struct SystemProbeReply {
    let status: SystemProbeStatus
    let platform: String?
    var cancelled = false
}

/// Todos os pedidos da barra passam por esta fila. Um toque pode cancelar uma consulta
/// de outro perfil, mas espera ela terminar antes de abrir a próxima conexão.
@MainActor
private final class SystemProber: ObservableObject {
    private var running: (id: UUID, profile: ServerProfile, task: Task<SystemProbeReply, Never>)?

    func cancel() { running?.task.cancel() }

    func check(_ profile: ServerProfile, priority: Bool = false) async -> SystemProbeReply {
        while let pending = running {
            if priority && pending.profile != profile { pending.task.cancel() }
            let reply = await pending.task.value
            if running?.id == pending.id { running = nil }
            if Task.isCancelled { return SystemProbeReply(status: .offline, platform: nil, cancelled: true) }
            if pending.profile == profile && !reply.cancelled { return reply }
        }
        guard !Task.isCancelled else { return SystemProbeReply(status: .offline, platform: nil, cancelled: true) }
        let id = UUID()
        let task = Task { () -> SystemProbeReply in
            let config = URLSessionConfiguration.ephemeral
            config.timeoutIntervalForRequest = 6
            config.timeoutIntervalForResource = 6
            let session = URLSession(configuration: config, delegate: SystemProbeDelegate(), delegateQueue: nil)
            defer { session.invalidateAndCancel() }
            guard let url = ConnectionConfig.versionURL(baseURL: profile.baseURL) else {
                return SystemProbeReply(status: .offline, platform: nil)
            }
            var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 6)
            request.setValue("Bearer \(profile.token)", forHTTPHeaderField: "Authorization")
            let response = (try? await session.data(for: request))?.1 as? HTTPURLResponse
            return SystemProbeReply(status: .from(httpStatus: response?.statusCode),
                platform: response?.value(forHTTPHeaderField: "X-Termpad-Platform"), cancelled: Task.isCancelled)
        }
        running = (id, profile, task)
        let reply = await task.value
        if running?.id == id { running = nil }
        return reply
    }
}
