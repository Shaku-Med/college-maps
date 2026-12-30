package expo.modules.classalarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class AlarmReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    when (intent.action) {
      Alarms.ACTION_FIRE -> {
        Alarms.fromIntent(intent)?.let { Alarms.ring(context, it) }
        // Only the next few are ever set, so each one that goes off sets one more.
        Alarms.scheduleAll(context)
      }
      Alarms.ACTION_STOP -> Alarms.fromIntent(intent)?.let { Alarms.silence(context, it) }
      Alarms.ACTION_SNOOZE -> Alarms.fromIntent(intent)?.let { Alarms.snooze(context, it) }
      else -> Alarms.scheduleAll(context)
    }
  }
}
