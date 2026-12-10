package expo.modules.classalarm

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

class AlarmSpec : Record {
  @Field var weekday: Int = 0
  @Field var hour: Int = 0
  @Field var minute: Int = 0
  @Field var title: String = ""
}

class ClassAlarmModule : Module() {
  private val context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("ClassAlarm")

    // Android has no separate alarm permission to ask for; notifications are asked for from JavaScript.
    Function("status") { "authorized" }

    AsyncFunction("requestAccess") { "authorized" }

    AsyncFunction("setAlarms") { alarms: List<AlarmSpec> ->
      val valid = alarms
        .filter { it.weekday in 1..7 && it.hour in 0..23 && it.minute in 0..59 }
        .distinctBy { it.weekday }
        .map { ClassAlarm(it.weekday, it.hour, it.minute, it.title.take(80)) }
      Alarms.replace(context, valid)
      valid.size
    }

    Function("canRingOnTime") { Alarms.exactAllowed(context) }

    Function("isBlocked") { Alarms.blocked(context) }

    Function("openAlarmSettings") {
      context.startActivity(Alarms.settingsIntent(context).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    Function("openOnTimeSettings") {
      val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:${context.packageName}"))
      } else {
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${context.packageName}"))
      }
      context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
  }
}
