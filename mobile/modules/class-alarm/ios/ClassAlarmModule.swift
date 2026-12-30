import CryptoKit
import ExpoModulesCore
import SwiftUI
#if canImport(AlarmKit)
import AlarmKit
#endif

struct AlarmSpec: Record {
  /// The day it rings, like "2027-01-28".
  @Field var date: String = ""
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

    Function("takesDates") { () -> Bool in
      return true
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
  private static let accent = Color(red: 18 / 255, green: 104 / 255, blue: 210 / 255)
  // Apple gives no number for how many one app may hold, only an error once it is too many.
  private static let maxAlarms = 60

  private struct Wanted {
    let id: UUID
    let date: Date
    let title: String
  }

  static func status() -> String {
    name(AlarmManager.shared.authorizationState)
  }

  static func request() async -> String {
    guard let state = try? await AlarmManager.shared.requestAuthorization() else {
      return "denied"
    }
    return name(state)
  }

  // Every alarm this app owns is one of these. Ones already set are left alone, so nothing is lost if the app closes halfway.
  /// Takes alarms soonest first and returns how many of them the phone now holds.
  static func replace(_ specs: [AlarmSpec]) async throws -> Int {
    let manager = AlarmManager.shared
    let existing = (try? manager.alarms) ?? []
    let wanted = manager.authorizationState == .authorized ? Array(specs.compactMap(read).prefix(maxAlarms)) : []
    let keep = Set(wanted.map(\.id))
    for alarm in existing where !keep.contains(alarm.id) && (specs.isEmpty || alarm.state != .alerting) {
      try? manager.cancel(id: alarm.id)
    }

    let already = Set(existing.map(\.id)).intersection(keep)
    var count = already.count
    for alarm in wanted where !already.contains(alarm.id) {
      do {
        try await schedule(alarm)
        count += 1
      } catch {
        // Out of room: the soonest ones are in, and the app tops up the rest next time it opens.
        if count == 0 {
          throw error
        }
        break
      }
    }
    return count
  }

  private static func schedule(_ alarm: Wanted) async throws {
    let alert = AlarmPresentation.Alert(
      title: LocalizedStringResource(stringLiteral: alarm.title),
      stopButton: AlarmButton(text: "Stop", textColor: .white, systemImageName: "stop.circle"),
      secondaryButton: nil,
      secondaryButtonBehavior: nil
    )
    let attributes = AlarmAttributes<ClassAlarmData>(presentation: AlarmPresentation(alert: alert), metadata: nil, tintColor: accent)
    _ = try await AlarmManager.shared.schedule(
      id: alarm.id,
      configuration: .alarm(schedule: .fixed(alarm.date), attributes: attributes, stopIntent: nil, secondaryIntent: nil, sound: .default)
    )
  }

  private static func read(_ spec: AlarmSpec) -> Wanted? {
    let parts = spec.date.split(separator: "-").compactMap { Int($0) }
    guard parts.count == 3, (0...23).contains(spec.hour), (0...59).contains(spec.minute) else {
      return nil
    }
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = .current
    let components = DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: spec.hour, minute: spec.minute)
    guard let date = calendar.date(from: components), date > Date() else {
      return nil
    }
    let title = String(spec.title.prefix(80))
    return Wanted(id: identifier(date, title), date: date, title: title)
  }

  // The same alarm always gets the same id, which is how one already on the phone is recognized.
  private static func identifier(_ date: Date, _ title: String) -> UUID {
    let d = Array(SHA256.hash(data: Data("\(Int(date.timeIntervalSince1970))|\(title)".utf8)))
    return UUID(uuid: (d[0], d[1], d[2], d[3], d[4], d[5], d[6], d[7], d[8], d[9], d[10], d[11], d[12], d[13], d[14], d[15]))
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
