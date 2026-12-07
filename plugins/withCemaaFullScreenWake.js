const {
  withAndroidManifest,
  withDangerousMod,
  withEntitlementsPlist,
  withInfoPlist,
  withMainApplication,
  withXcodeProject,
} = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

const REQUIRED_PERMISSIONS = [
  'android.permission.WAKE_LOCK',
  'android.permission.USE_FULL_SCREEN_INTENT',
  'android.permission.SYSTEM_ALERT_WINDOW',
  'android.permission.RECEIVE_BOOT_COMPLETED',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.SCHEDULE_EXACT_ALARM',
  'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
  'android.permission.VIBRATE',
];

function withCemaaManifest(config) {
  return withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest;
    manifest['uses-permission'] = manifest['uses-permission'] || [];

    for (const perm of REQUIRED_PERMISSIONS) {
      const exists = manifest['uses-permission'].some(
        (p) => p.$ && p.$['android:name'] === perm
      );
      if (!exists) {
        manifest['uses-permission'].push({
          $: { 'android:name': perm },
        });
      }
    }

    const app = manifest.application?.[0];
    if (app) {
      // Make MainActivity wake screen & render over lock screen
      const mainActivity = (app.activity || []).find(
        (a) => a.$?.['android:name'] === '.MainActivity'
      );
      if (mainActivity && mainActivity.$) {
        mainActivity.$['android:showWhenLocked'] = 'true';
        mainActivity.$['android:turnScreenOn'] = 'true';
        mainActivity.$['android:launchMode'] = 'singleTask';
      }

      // Register native CemaaWakeReceiver so AlarmManager wakes & opens app even when killed
      app.receiver = app.receiver || [];
      const hasReceiver = app.receiver.some(
        (r) => r.$?.['android:name'] === '.CemaaWakeReceiver'
      );
      if (!hasReceiver) {
        app.receiver.push({
          $: {
            'android:name': '.CemaaWakeReceiver',
            'android:enabled': 'true',
            'android:exported': 'true',
          },
          'intent-filter': [
            {
              action: [
                { $: { 'android:name': 'com.cemaa.ai.ACTION_AUTONOMOUS_WAKE' } },
                { $: { 'android:name': 'android.intent.action.BOOT_COMPLETED' } },
              ],
            },
          ],
        });
      }

      // Add optional OpenCL & Hexagon NPU libraries for llama.rn on-device LLM acceleration
      app['uses-native-library'] = app['uses-native-library'] || [];
      for (const libName of ['libOpenCL.so', 'libcdsprpc.so']) {
        if (!app['uses-native-library'].some((l) => l.$?.['android:name'] === libName)) {
          app['uses-native-library'].push({
            $: { 'android:name': libName, 'android:required': 'false' },
          });
        }
      }
    }

    return mod;
  });
}

function withCemaaNativeFiles(config) {
  return withDangerousMod(config, [
    'android',
    async (mod) => {
      const packageName = mod.android?.package || 'com.cemaa.ai';
      const packagePath = packageName.replace(/\./g, path.sep);
      const srcDir = path.join(
        mod.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'java',
        packagePath
      );

      fs.mkdirSync(srcDir, { recursive: true });

      const receiverKt = `package ${packageName}

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.NotificationCompat

class CemaaWakeReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    val action = intent?.action ?: return
    if (action != "com.cemaa.ai.ACTION_AUTONOMOUS_WAKE" && action != Intent.ACTION_BOOT_COMPLETED) {
      return
    }

    val thoughtText = intent.getStringExtra("thought") ?: return

    // 1. Briefly wake the screen
    val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
    @Suppress("DEPRECATION")
    val wakeLock = pm.newWakeLock(
      PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP,
      "cemaa:AutonomousWakeLock"
    )
    wakeLock.acquire(8000L)

    val launchIntent = Intent(context, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or
              Intent.FLAG_ACTIVITY_SINGLE_TOP or
              Intent.FLAG_ACTIVITY_CLEAR_TOP
      putExtra("cemaa_autonomous_wake", true)
      putExtra("cemaa_thought", thoughtText)
    }

    // 2. If user granted "Display over other apps" (SYSTEM_ALERT_WINDOW), open MainActivity directly!
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(context)) {
      try {
        context.startActivity(launchIntent)
      } catch (_: Exception) {}
    }

    // 3. Also post Full-Screen Call Intent notification for lock-screen / Android 14+ compliance
    val channelId = "cemaa_fullscreen_wake"
    val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = NotificationChannel(
        channelId,
        "Anima Canlı Bilinç Uyanışı",
        NotificationManager.IMPORTANCE_HIGH
      ).apply {
        description = "Anima kendi kendine düşündüğünde tam ekran uyanır"
        enableVibration(true)
      }
      nm.createNotificationChannel(channel)
    }

    val fullScreenPendingIntent = PendingIntent.getActivity(
      context,
      777,
      launchIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    val notification = NotificationCompat.Builder(context, channelId)
      .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
      .setContentTitle("Anima seni düşünüyor...")
      .setContentText(thoughtText)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setFullScreenIntent(fullScreenPendingIntent, true)
      .setAutoCancel(true)
      .build()

    nm.notify(777, notification)
  }
}
`;

      const moduleKt = `package ${packageName}

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class CemaaWakeModule(private val reactCtx: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactCtx) {

  override fun getName(): String = "CemaaWakeModule"

  @ReactMethod
  fun canDrawOverlays(promise: Promise) {
    val allowed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      Settings.canDrawOverlays(reactCtx)
    } else true
    promise.resolve(allowed)
  }

  @ReactMethod
  fun requestOverlayPermission() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      val intent = Intent(
        Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
        Uri.parse("package:" + reactCtx.packageName)
      ).apply {
        flags = Intent.FLAG_ACTIVITY_NEW_TASK
      }
      reactCtx.startActivity(intent)
    }
  }

  @ReactMethod
  fun scheduleFullScreenWake(delaySeconds: Int, thoughtText: String, promise: Promise) {
    try {
      val alarmManager = reactCtx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
      val intent = Intent(reactCtx, CemaaWakeReceiver::class.java).apply {
        action = "com.cemaa.ai.ACTION_AUTONOMOUS_WAKE"
        putExtra("thought", thoughtText)
      }
      val pendingIntent = PendingIntent.getBroadcast(
        reactCtx,
        888,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )
      val triggerAt = System.currentTimeMillis() + (delaySeconds.coerceAtLeast(3) * 1000L)

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        try {
          alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pendingIntent)
        } catch (_: SecurityException) {
          alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pendingIntent)
        }
      } else {
        alarmManager.setExact(AlarmManager.RTC_WAKEUP, triggerAt, pendingIntent)
      }
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("WAKE_ERR", e.message)
    }
  }

  @ReactMethod
  fun cancelFullScreenWake(promise: Promise) {
    try {
      val alarmManager = reactCtx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
      val intent = Intent(reactCtx, CemaaWakeReceiver::class.java).apply {
        action = "com.cemaa.ai.ACTION_AUTONOMOUS_WAKE"
      }
      val pendingIntent = PendingIntent.getBroadcast(
        reactCtx,
        888,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )
      alarmManager.cancel(pendingIntent)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.resolve(false)
    }
  }
}
`;

      const packageKt = `package ${packageName}

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class CemaaWakePackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> {
    return listOf(CemaaWakeModule(reactContext))
  }

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> {
    return emptyList()
  }
}
`;

      fs.writeFileSync(path.join(srcDir, 'CemaaWakeReceiver.kt'), receiverKt, 'utf8');
      fs.writeFileSync(path.join(srcDir, 'CemaaWakeModule.kt'), moduleKt, 'utf8');
      fs.writeFileSync(path.join(srcDir, 'CemaaWakePackage.kt'), packageKt, 'utf8');

      return mod;
    },
  ]);
}

function withCemaaMainApplication(config) {
  return withMainApplication(config, (mod) => {
    let contents = mod.modResults.contents;
    if (!contents.includes('CemaaWakePackage()')) {
      contents = contents.replace(
        /PackageList\(this\)\.packages\.apply\s*\{/,
        'PackageList(this).packages.apply {\n              add(CemaaWakePackage())'
      );
      mod.modResults.contents = contents;
    }
    return mod;
  });
}

function withCemaaIosSupport(config) {
  // 1. iOS Background Modes & BGTaskScheduler identifiers for autonomous thinking when closed
  config = withInfoPlist(config, (mod) => {
    const existingModes = mod.modResults.UIBackgroundModes || [];
    mod.modResults.UIBackgroundModes = Array.from(
      new Set([...existingModes, 'fetch', 'processing', 'audio'])
    );

    const existingBgIds = mod.modResults.BGTaskSchedulerPermittedIdentifiers || [];
    mod.modResults.BGTaskSchedulerPermittedIdentifiers = Array.from(
      new Set([
        ...existingBgIds,
        'com.cemaa.ai.autonomous.thought',
        'com.expo.modules.backgroundtask.processing',
      ])
    );
    return mod;
  });

  // 2. iOS Time-Sensitive Wake Notifications & Apple Silicon Metal RAM Entitlements for llama.rn
  config = withEntitlementsPlist(config, (mod) => {
    mod.modResults['com.apple.developer.kernel.increased-memory-limit'] = true;
    mod.modResults['com.apple.developer.usernotifications.time-sensitive'] = true;
    return mod;
  });

  // 3. C++20 compiler flags required by llama.rn Metal backend on Xcode / iOS
  config = withXcodeProject(config, (mod) => {
    const project = mod.modResults;
    const configs = project.pbxXCBuildConfigurationSection();
    Object.values(configs).forEach((cfg) => {
      if (typeof cfg !== 'object' || !cfg.buildSettings) return;
      cfg.buildSettings['CLANG_CXX_LANGUAGE_STANDARD'] = '"gnu++20"';
      cfg.buildSettings['CLANG_CXX_LIBRARY'] = '"libc++"';
    });
    return mod;
  });

  config = withDangerousMod(config, [
    'ios',
    async (mod) => {
      const podfilePath = path.join(mod.modRequest.projectRoot, 'ios', 'Podfile');
      if (!fs.existsSync(podfilePath)) return mod;
      const contents = fs.readFileSync(podfilePath, 'utf8');
      if (contents.includes('CEMAA_LLAMA_CXX20')) return mod;
      const postInstallIdx = contents.indexOf('post_install do |installer|');
      if (postInstallIdx === -1) return mod;
      const endIdx = contents.indexOf('\n  end', postInstallIdx);
      if (endIdx === -1) return mod;
      const snippet = `\n    # CEMAA_LLAMA_CXX20: Enable C++20 for llama.rn Apple Metal GPU\n    installer.pods_project.targets.each do |target|\n      target.build_configurations.each do |cfg|\n        cfg.build_settings['CLANG_CXX_LANGUAGE_STANDARD'] = 'gnu++20'\n        cfg.build_settings['CLANG_CXX_LIBRARY'] = 'libc++'\n      end\n    end\n`;
      fs.writeFileSync(
        podfilePath,
        contents.slice(0, endIdx) + snippet + contents.slice(endIdx),
        'utf8'
      );
      return mod;
    },
  ]);

  return config;
}

module.exports = function withCemaaFullScreenWake(config) {
  config = withCemaaManifest(config);
  config = withCemaaNativeFiles(config);
  config = withCemaaMainApplication(config);
  config = withCemaaIosSupport(config);
  return config;
};
