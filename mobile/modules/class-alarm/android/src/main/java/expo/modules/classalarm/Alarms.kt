package expo.modules.classalarm

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar

/**
 * One alarm on `date`, like "2027-01-28". Version 1.1.0 saved them with only a `weekday` (1 is Sunday, like Calendar);
 * those keep ringing every week after an update, until the app is opened and sends dates.
 */
data class ClassAlarm(val weekday: Int, val hour: Int, val minute: Int, val title: String, val date: String = "") {
  val key get() = if (date.isEmpty()) "w$weekday" else "d$date"
}

object Alarms {
  const val ACTION_FIRE = "expo.modules.classalarm.FIRE"
  const val ACTION_STOP = "expo.modules.classalarm.STOP"
  const val ACTION_SNOOZE = "expo.modules.classalarm.SNOOZE"

  private const val PREFS = "csimap.classAlarms"
  private const val KEY = "alarms"
  private const val CHANNEL = "class-alarm"
  // Enough that one missed wake up never ends the chain; each one that rings sets the next.
  private const val SET_AHEAD = 10
  private const val SNOOZE_MS = 9 * 60_000L
  private const val PENDING_SNOOZE = "pending-snooze"
  private const val RING_FOR_MS = 10 * 60_000L

  fun exactAllowed(context: Context): Boolean =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.S || manager(context).canScheduleExactAlarms()

  fun replace(context: Context, alarms: List<ClassAlarm>) {
    val before = load(context)
    if (before != alarms) {
      for (alarm in before) manager(context).cancel(firing(context, alarm, snoozed = false))
      // A snooze outlives the app being opened, and only goes when the alarms are switched off.
      if (alarms.isEmpty()) before.firstOrNull()?.let { manager(context).cancel(firing(context, it, snoozed = true)) }
      save(context, alarms)
    }
    // Made up front so the student can find and change it in Settings before it ever rings.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      context.getSystemService(NotificationManager::class.java)?.createNotificationChannel(channel())
    }
    scheduleAll(context)
  }

  /** True when the student turned these alarms off in the phone's Settings, so they would ring silently or not at all. */
  fun blocked(context: Context): Boolean {
    val notifications = context.getSystemService(NotificationManager::class.java) ?: return false
    if (!notifications.areNotificationsEnabled()) return true
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false
    return notifications.getNotificationChannel(CHANNEL)?.importance == NotificationManager.IMPORTANCE_NONE
  }

  fun settingsIntent(context: Context): Intent =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && context.getSystemService(NotificationManager::class.java)?.areNotificationsEnabled() == true) {
      Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
        .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
        .putExtra(Settings.EXTRA_CHANNEL_ID, CHANNEL)
    } else {
      Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
    }

  fun scheduleAll(context: Context) {
    load(context)
      .mapNotNull { alarm -> nextTime(alarm)?.let { alarm to it } }
      .sortedBy { it.second }
      .take(SET_AHEAD)
      .forEach { (alarm, at) -> set(context, alarm, at, snoozed = false) }
  }

  fun ring(context: Context, alarm: ClassAlarm) {
    val notifications = context.getSystemService(NotificationManager::class.java) ?: return
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      notifications.createNotificationChannel(channel())
      Notification.Builder(context, CHANNEL).setTimeoutAfter(RING_FOR_MS)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(context)
        .setPriority(Notification.PRIORITY_MAX)
        .setSound(alarmSound(), AudioManager.STREAM_ALARM)
        .setVibrate(VIBRATION)
    }
    val notification = builder
      .setSmallIcon(context.applicationInfo.icon)
      .setContentTitle(alarm.title)
      .setContentText("Time to get up for class")
      .setCategory(Notification.CATEGORY_ALARM)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .setColor(0xFF1268D2.toInt())
      .setAutoCancel(true)
      .setContentIntent(openApp(context))
      .setDeleteIntent(action(context, ACTION_STOP, alarm))
      .addAction(Notification.Action.Builder(null as Icon?, "Snooze 9 min", action(context, ACTION_SNOOZE, alarm)).build())
      .addAction(Notification.Action.Builder(null as Icon?, "Stop", action(context, ACTION_STOP, alarm)).build())
      .build()
    // Keeps the sound going until it is stopped, like a clock alarm, instead of one chime.
    notification.flags = notification.flags or Notification.FLAG_INSISTENT
    try {
      notifications.notify(alarm.key.hashCode(), notification)
    } catch (_: SecurityException) {
      // Notifications were turned off for the app, so there is nothing to show.
    }
  }

  fun silence(context: Context, alarm: ClassAlarm) {
    context.getSystemService(NotificationManager::class.java)?.cancel(alarm.key.hashCode())
  }

  fun snooze(context: Context, alarm: ClassAlarm) {
    silence(context, alarm)
    set(context, alarm, System.currentTimeMillis() + SNOOZE_MS, snoozed = true)
  }

  fun fromIntent(intent: Intent): ClassAlarm? {
    val weekday = intent.getIntExtra("weekday", 0)
    if (weekday !in 1..7) return null
    return ClassAlarm(weekday, intent.getIntExtra("hour", 0), intent.getIntExtra("minute", 0), intent.getStringExtra("title") ?: "Class today", intent.getStringExtra("date") ?: "")
  }

  private val VIBRATION = longArrayOf(0, 800, 600, 800)

  private fun manager(context: Context) = context.getSystemService(AlarmManager::class.java)

  private fun set(context: Context, alarm: ClassAlarm, at: Long, snoozed: Boolean) {
    val fire = firing(context, alarm, snoozed)
    try {
      if (exactAllowed(context)) {
        manager(context).setAlarmClock(AlarmManager.AlarmClockInfo(at, openApp(context)), fire)
      } else {
        // Without exact alarms Android may run it a few minutes late, which beats not ringing at all.
        manager(context).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, fire)
      }
    } catch (_: SecurityException) {
      manager(context).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, fire)
    }
  }

  private fun nextTime(alarm: ClassAlarm, now: Long = System.currentTimeMillis()): Long? {
    val day = Calendar.getInstance()
    if (alarm.date.isNotEmpty()) {
      val (year, month, date) = alarm.date.split("-").map { it.toInt() }
      day.clear()
      day.set(year, month - 1, date, alarm.hour, alarm.minute)
      return day.timeInMillis.takeIf { it > now }
    }
    for (ahead in 0..7) {
      day.timeInMillis = now
      day.add(Calendar.DAY_OF_YEAR, ahead)
      day.set(Calendar.HOUR_OF_DAY, alarm.hour)
      day.set(Calendar.MINUTE, alarm.minute)
      day.set(Calendar.SECOND, 0)
      day.set(Calendar.MILLISECOND, 0)
      if (day.get(Calendar.DAY_OF_WEEK) == alarm.weekday && day.timeInMillis > now + 30_000) return day.timeInMillis
    }
    return now + 7 * 24 * 60 * 60_000L
  }

  private fun intent(context: Context, action: String, alarm: ClassAlarm, path: String) =
    Intent(context, AlarmReceiver::class.java)
      .setAction(action)
      // One snooze at a time, whichever alarm it came from.
      .setData(Uri.parse(if (path == PENDING_SNOOZE) "csimap-alarm://$path" else "csimap-alarm://${alarm.key}/$path"))
      .putExtra("weekday", alarm.weekday)
      .putExtra("hour", alarm.hour)
      .putExtra("minute", alarm.minute)
      .putExtra("title", alarm.title)
      .putExtra("date", alarm.date)

  private fun firing(context: Context, alarm: ClassAlarm, snoozed: Boolean) =
    PendingIntent.getBroadcast(
      context, 0, intent(context, ACTION_FIRE, alarm, if (snoozed) PENDING_SNOOZE else "week"),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

  private fun action(context: Context, action: String, alarm: ClassAlarm) =
    PendingIntent.getBroadcast(
      context, 0, intent(context, action, alarm, action.substringAfterLast('.').lowercase()),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

  private fun openApp(context: Context): PendingIntent {
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: Intent()
    return PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  private fun alarmSound(): Uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM) ?: Settings.System.DEFAULT_ALARM_ALERT_URI

  private fun channel() = NotificationChannel(CHANNEL, "Morning class alarm", NotificationManager.IMPORTANCE_HIGH).apply {
    description = "Rings before your first class of the day"
    setSound(
      alarmSound(),
      AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build(),
    )
    enableVibration(true)
    vibrationPattern = VIBRATION
    lockscreenVisibility = Notification.VISIBILITY_PUBLIC
    setBypassDnd(true)
  }

  private fun load(context: Context): List<ClassAlarm> {
    val raw = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null) ?: return emptyList()
    return try {
      val array = JSONArray(raw)
      (0 until array.length()).mapNotNull { index ->
        val item = array.optJSONObject(index) ?: return@mapNotNull null
        val weekday = item.optInt("weekday")
        if (weekday !in 1..7) null
        else ClassAlarm(weekday, item.optInt("hour"), item.optInt("minute"), item.optString("title"), item.optString("date"))
      }
    } catch (_: Exception) {
      emptyList()
    }
  }

  private fun save(context: Context, alarms: List<ClassAlarm>) {
    val array = JSONArray()
    for (alarm in alarms) {
      array.put(JSONObject().put("weekday", alarm.weekday).put("hour", alarm.hour).put("minute", alarm.minute).put("title", alarm.title).put("date", alarm.date))
    }
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, array.toString()).apply()
  }
}
