import Foundation
import UserNotifications

/// Gerencia notificações locais do iPadOS quando uma aba em segundo plano conclui uma tarefa.
final class NotificationManager: NSObject, UNUserNotificationCenterDelegate {
    static let shared = NotificationManager()

    private override init() {
        super.init()
    }

    func configure() {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        center.requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
    }

    func notify(title: String, body: String) {
        let cleanTitle = String(title.trimmingCharacters(in: .whitespacesAndNewlines).prefix(80))
        let cleanBody = String(body.trimmingCharacters(in: .whitespacesAndNewlines).prefix(160))
        guard !cleanTitle.isEmpty, !cleanBody.isEmpty else { return }

        let content = UNMutableNotificationContent()
        content.title = cleanTitle
        content.body = cleanBody
        content.sound = .default

        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: 0.1, repeats: false)
        let request = UNNotificationRequest(
            identifier: "termpad-\(UUID().uuidString)",
            content: content,
            trigger: trigger
        )
        UNUserNotificationCenter.current().add(request, withCompletionHandler: nil)
    }

    // Exibe banner discreto mesmo quando o usuário estiver em outra aba dentro do app.
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .sound])
    }
}
