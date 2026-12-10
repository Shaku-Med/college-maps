import ExpoModulesCore
import SwiftUI
#if canImport(AlarmKit)
import AlarmKit
#endif

struct AlarmSpec: Record {
  @Field var weekday: Int = 0
  @Field var hour: Int = 0
  @Field var minute: Int = 0
  @Field var title: String = ""
}

public class ClassAlarmModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ClassAlarm")

    Function("status") { () -> String in
      #if canImport(AlarmKit)
      if #available(iOS 26.0, *) {
        return ClassAlarms.status()
      }
      #endif
      return "unsupported"
    }

    AsyncFunction("requestAccess") { () async -> String in
      #if canImport(AlarmKit)
      if #available(iOS 26.0, *) {
        return await ClassAlarms.request()
      }
      #endif
      return "unsupported"
    }

    AsyncFunction("setAlarms") { (alarms: [AlarmSpec]) async throws -> Int in
      #if canImport(AlarmKit)
      if #available(iOS 26.0, *) {
        return try await ClassAlarms.replace(alarms)
      }
      #endif
      return 0
    }
  }
}

#if canImport(AlarmKit)
@available(iOS 26.0, *)
struct ClassAlarmData: AlarmMetadata {}

@available(iOS 26.0, *)
enum ClassAlarms {
  private static let weekdays: [Locale.Weekday] = [.sunday, .monday, .tuesday, .wednesday, .thursday, .friday, .saturday]
  private static let accent = Color(red: 18 / 255, green: 104 / 255, blue: 210 / 255)

  static func status() -> String {
    name(AlarmManager.shared.authorizationState)
  }

  static func request() async -> String {
    guard let state = try? await AlarmManager.shared.requestAuthorization() else {
      return "denied"
    }
    return name(state)
  }

  // Every alarm this app owns is one of these, so replacing them all keeps the phone in step with the schedule.
  /// Returns how many alarms the phone now holds for this app.
  static func replace(_ specs: [AlarmSpec]) async throws -> Int {
    let manager = AlarmManager.shared
    for alarm in (try? manager.alarms) ?? [] {
      try? manager.cancel(id: alarm.id)
    }
    guard manager.authorizationState == .authorized else {
      return 0
    }
    for spec in specs.prefix(7) {
      guard (1...7).contains(spec.weekday), (0...23).contains(spec.hour), (0...59).contains(spec.minute) else {
        continue
      }
      let alert = AlarmPresentation.Alert(
        title: LocalizedStringResource(stringLiteral: String(spec.title.prefix(80))),
        stopButton: AlarmButton(text: "Stop", textColor: .white, systemImageName: "stop.circle"),
        secondaryButton: nil,
        secondaryButtonBehavior: nil
      )
      let attributes = AlarmAttributes<ClassAlarmData>(presentation: AlarmPresentation(alert: alert), metadata: nil, tintColor: accent)
      let time = Alarm.Schedule.Relative.Time(hour: spec.hour, minute: spec.minute)
      let schedule = Alarm.Schedule.relative(.init(time: time, repeats: .weekly([weekdays[spec.weekday - 1]])))
      _ = try await manager.schedule(
        id: UUID(),
        configuration: .alarm(schedule: schedule, attributes: attributes, stopIntent: nil, secondaryIntent: nil, sound: .default)
      )
    }
    return (try? manager.alarms.count) ?? 0
  }

  private static func name(_ state: AlarmManager.AuthorizationState) -> String {
    switch state {
    case .authorized:
      return "authorized"
    case .notDetermined:
      return "notDetermined"
    case .denied:
      return "denied"
    @unknown default:
      return "denied"
    }
  }
}
#endif
