package com.myrnapp.telecom

import android.Manifest
import android.app.role.RoleManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.MediaRecorder
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.CallLog
import android.provider.Settings
import android.telecom.TelecomManager
import android.telephony.PhoneStateListener
import android.telephony.TelephonyCallback
import android.telephony.TelephonyManager
import android.util.Log
import androidx.core.app.ActivityCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.asRequestBody
import java.io.File
import java.io.IOException

class TelecomModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {

    private var mediaRecorder: MediaRecorder? = null
    private var isRecording = false
    private var recordingPath: String? = null

    // Runtime telephony listener — reliable OFFHOOK/IDLE detection, since the
    // manifest PHONE_STATE receiver is not delivered on some OEMs (e.g. Samsung/A16).
    private var telephonyManager: TelephonyManager? = null
    private var telephonyCallback: TelephonyCallback? = null
    private var phoneStateListener: PhoneStateListener? = null
    private var lastDialedNumber: String? = null
    private var lastCallState: Int = TelephonyManager.CALL_STATE_IDLE
    // Latest known backend URL, so a native call-end can upload without waiting on JS.
    private var lastServerUrl: String = ""
    // Latest known auth token (JWT), sent as a Bearer header on native uploads so the
    // recording endpoint can authenticate a call-end upload that JS didn't initiate.
    private var lastAuthToken: String = ""
    // Single shared HTTP client — reused across uploads instead of allocating per call.
    private val httpClient: OkHttpClient by lazy { OkHttpClient() }
    // When the current call was placed — used to pick the Samsung recording that
    // belongs to THIS call (newest .m4a written at/after this time).
    private var callStartTime: Long = 0L

    init {
        instance = this
    }

    override fun getName(): String {
        return "TelecomModule"
    }

    @ReactMethod
    fun checkPermissions(promise: Promise) {
        val context = reactApplicationContext
        val permissions = arrayOf(
            Manifest.permission.CALL_PHONE,
            Manifest.permission.READ_PHONE_STATE,
            Manifest.permission.READ_CALL_LOG,
            Manifest.permission.RECORD_AUDIO
        )

        val result = Arguments.createMap()
        var allGranted = true

        for (permission in permissions) {
            val status = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED
            } else {
                true
            }
            result.putBoolean(permission.substringAfterLast("."), status)
            if (!status) {
                allGranted = false
            }
        }
        result.putBoolean("allGranted", allGranted)
        promise.resolve(result)
    }

    @ReactMethod
    fun placeCall(phoneNumber: String, callId: String, promise: Promise) {
        val context = reactApplicationContext
        activeCallId = callId

        val intent = Intent(Intent.ACTION_CALL).apply {
            data = Uri.parse("tel:$phoneNumber")
            flags = Intent.FLAG_ACTIVITY_NEW_TASK
        }

        if (ActivityCompat.checkSelfPermission(context, Manifest.permission.CALL_PHONE) == PackageManager.PERMISSION_GRANTED) {
            try {
                context.startActivity(intent)
                // Register a runtime telephony listener to reliably catch call end.
                lastDialedNumber = phoneNumber
                callStartTime = System.currentTimeMillis()
                registerCallStateListener(context, phoneNumber)
                val response = Arguments.createMap().apply {
                    putBoolean("success", true)
                    putString("callId", callId)
                }
                promise.resolve(response)
            } catch (e: Exception) {
                promise.reject("CALL_FAILED", "Failed to start call intent: ${e.message}")
            }
        } else {
            promise.reject("PERMISSION_DENIED", "CALL_PHONE permission is not granted")
        }
    }

    @ReactMethod
    fun requestDefaultDialer(promise: Promise) {
        val context = reactApplicationContext
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val roleManager = context.getSystemService(Context.ROLE_SERVICE) as RoleManager
                if (roleManager.isRoleAvailable(RoleManager.ROLE_DIALER)) {
                    if (roleManager.isRoleHeld(RoleManager.ROLE_DIALER)) {
                        promise.resolve("ALREADY_DEFAULT")
                        return
                    }
                    val intent = roleManager.createRequestRoleIntent(RoleManager.ROLE_DIALER)
                    intent.flags = Intent.FLAG_ACTIVITY_NEW_TASK
                    context.startActivity(intent)
                    promise.resolve("REQUESTED")
                } else {
                    promise.reject("ROLE_UNAVAILABLE", "Dialer role is not available")
                }
            } else {
                val telecomManager = context.getSystemService(Context.TELECOM_SERVICE) as TelecomManager
                val currentDefault = telecomManager.defaultDialerPackage
                if (currentDefault == context.packageName) {
                    promise.resolve("ALREADY_DEFAULT")
                    return
                }
                @Suppress("DEPRECATION")
                val intent = Intent(TelecomManager.ACTION_CHANGE_DEFAULT_DIALER).apply {
                    putExtra(TelecomManager.EXTRA_CHANGE_DEFAULT_DIALER_PACKAGE_NAME, context.packageName)
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
                context.startActivity(intent)
                promise.resolve("REQUESTED")
            }
        } catch (e: Exception) {
            promise.reject("ROLE_ERROR", "Failed to request default dialer: ${e.message}")
        }
    }

    @ReactMethod
    fun startRecording(callId: String, promise: Promise) {
        beginRecording(callId, promise)
    }

    // Starts the recorder. Callable from JS (with a promise) OR natively from the
    // call-state listener (promise = null). Native invocation is essential because
    // JS setTimeout is frozen while the app is backgrounded during the GSM call, so
    // a JS-timer-driven start fires only after the call has already ended.
    @Synchronized
    private fun beginRecording(callId: String, promise: Promise?) {
        val context = reactApplicationContext

        if (ActivityCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            promise?.reject("PERMISSION_DENIED", "RECORD_AUDIO permission is not granted")
            return
        }

        if (isRecording) {
            promise?.reject("ALREADY_RECORDING", "A recording session is already active")
            return
        }

        // Reserve the slot synchronously so a concurrent start can't race in.
        isRecording = true

        // .m4a — AAC audio (the production standard for voice/call recordings;
        // plays natively in browsers and every OS file manager).
        val file = File(context.cacheDir, "recording_${callId}.m4a")
        recordingPath = file.absolutePath

        // Run everything on a background thread — NEVER block the main thread
        Thread {
            try {
                // ── Enable speakerphone so mic can pick up both sides acoustically
                enableSpeakerphone(context, true)

                // ── Wait 500ms for audio routing to settle (background thread, safe to sleep)
                Thread.sleep(500)

                val recorder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    MediaRecorder(context)
                } else {
                    @Suppress("DEPRECATION")
                    MediaRecorder()
                }

                recorder.apply {
                    setAudioSource(MediaRecorder.AudioSource.MIC)
                    setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
                    setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
                    setAudioEncodingBitRate(128000)
                    setAudioSamplingRate(44100)
                    setOutputFile(recordingPath)
                    prepare()
                    start()
                }

                mediaRecorder = recorder
                Log.d("TelecomModule", "🎙 Recording started: $recordingPath")

                Handler(Looper.getMainLooper()).post {
                    val response = Arguments.createMap().apply {
                        putString("path", recordingPath)
                        putBoolean("success", true)
                    }
                    promise?.resolve(response)
                }
            } catch (e: Exception) {
                Log.e("TelecomModule", "🎙 Recording failed: ${e.message}")
                isRecording = false
                mediaRecorder = null
                Handler(Looper.getMainLooper()).post {
                    promise?.reject("RECORD_ERROR", "Failed to start recording: ${e.message}")
                }
            }
        }.start()
    }

    @ReactMethod
    fun stopRecording(serverUrl: String, promise: Promise) {
        // Remember the URL so a native, call-end-driven stop can also upload.
        if (serverUrl.isNotBlank()) lastServerUrl = serverUrl
        stopAndUpload(serverUrl, promise)
    }

    // Stops the recorder, finalizes the .m4a, and uploads it. `promise` may be null
    // when invoked internally from the call-end (IDLE) handler.
    @Synchronized
    private fun stopAndUpload(serverUrl: String, promise: Promise?) {
        if (!isRecording || mediaRecorder == null) {
            val response = Arguments.createMap().apply {
                putBoolean("success", false)
                putString("message", "No active recording to stop")
            }
            promise?.resolve(response)
            return
        }

        try {
            // stop() flushes and writes the container trailer — without it the file
            // is unplayable ("moov atom not found"). Guard it so a failed stop still
            // releases the recorder instead of leaking it into the next call.
            try {
                mediaRecorder?.stop()
            } catch (e: Exception) {
                Log.e("TelecomModule", "🎙 stop() failed (file may be truncated): ${e.message}")
            }
            mediaRecorder?.release()
            mediaRecorder = null
            isRecording = false

            // ── Reset audio routing back to normal after call ends
            enableSpeakerphone(reactApplicationContext, false)
            val audioManager = reactApplicationContext.getSystemService(Context.AUDIO_SERVICE) as AudioManager
            audioManager.mode = AudioManager.MODE_NORMAL

            val localPath = recordingPath
            recordingPath = null

            if (localPath == null) {
                promise?.reject("FILE_ERROR", "Recording path is null")
                return
            }

            val file = File(localPath)
            if (!file.exists() || file.length() == 0L) {
                promise?.reject("FILE_ERROR", "Recorded file missing/empty at: $localPath")
                return
            }

            // Normalize host the same way as the native harvest upload — OkHttp can't
            // resolve the literal "localhost" that JS/socket.io uses, so map it to
            // 127.0.0.1 (works over `adb reverse`).
            val uploadUrl = serverUrl.replace("localhost", "127.0.0.1")
            Log.d("TelecomModule", "🎙 Uploading recording: $localPath (${file.length()} bytes) → $uploadUrl")
            val callId = activeCallId ?: "UNKNOWN"

            // Upload on background thread
            Thread {
                try {
                    val requestBody = file.asRequestBody("audio/mp4".toMediaTypeOrNull())
                    val builder = Request.Builder()
                        .url("$uploadUrl/api/calls/$callId/recording")
                        .post(requestBody)
                        .addHeader("Content-Type", "audio/mp4")
                    if (lastAuthToken.isNotBlank()) {
                        builder.addHeader("Authorization", "Bearer $lastAuthToken")
                    }
                    httpClient.newCall(builder.build()).execute().use { response ->
                        if (!response.isSuccessful) {
                            Log.e("TelecomModule", "🎙 Upload failed: ${response.code}")
                            Handler(Looper.getMainLooper()).post {
                                promise?.reject("UPLOAD_FAILED", "Server error: ${response.code} ${response.message}")
                            }
                            return@Thread
                        }

                        val responseBody = response.body?.string() ?: ""
                        file.delete()
                        Log.d("TelecomModule", "🎙 Upload success: $responseBody")

                        Handler(Looper.getMainLooper()).post {
                            val result = Arguments.createMap().apply {
                                putBoolean("success", true)
                                putString("path", localPath)
                                putString("serverResponse", responseBody)
                            }
                            promise?.resolve(result)
                        }
                    }
                } catch (e: IOException) {
                    Log.e("TelecomModule", "🎙 Upload network error: ${e.message}")
                    Handler(Looper.getMainLooper()).post {
                        promise?.reject("UPLOAD_FAILED", "Network error: ${e.message}")
                    }
                } catch (e: Exception) {
                    Log.e("TelecomModule", "🎙 Upload error: ${e.message}")
                    Handler(Looper.getMainLooper()).post {
                        promise?.reject("UPLOAD_FAILED", "Upload error: ${e.message}")
                    }
                }
            }.start()

        } catch (e: java.lang.Exception) {
            Log.e("TelecomModule", "🎙 stopAndUpload error: ${e.message}")
            mediaRecorder = null
            isRecording = false
            promise?.reject("STOP_RECORD_ERROR", "Failed to stop recording: ${e.message}")
        }
    }

    @ReactMethod
    fun getActiveCallId(promise: Promise) {
        promise.resolve(activeCallId)
    }

    @ReactMethod
    fun clearActiveCallId() {
        activeCallId = null
    }

    @ReactMethod
    fun setServerUrl(url: String) {
        if (url.isNotBlank()) lastServerUrl = url
    }

    @ReactMethod
    fun setAuthToken(token: String) {
        // May be cleared on logout (empty string) — store as-is.
        lastAuthToken = token
    }

    // ── Runtime telephony call-state listener ──────────────────────────────
    // Registered when a call is placed. Fires OFFHOOK when dialing begins and
    // IDLE when the call ends. On IDLE we read the system Call Log to obtain the
    // exact talk duration (0 for unanswered calls), then emit it to JS.
    private fun registerCallStateListener(context: Context, number: String) {
        try {
            // Tear down any listener left over from a previous call. Without this, a call
            // that was cancelled before OFFHOOK (so IDLE never triggered the teardown)
            // leaves its callback registered, and each new call orphans another one.
            unregisterCallStateListener()

            lastCallState = TelephonyManager.CALL_STATE_IDLE
            val tm = context.getSystemService(Context.TELEPHONY_SERVICE) as TelephonyManager
            telephonyManager = tm

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val cb = object : TelephonyCallback(), TelephonyCallback.CallStateListener {
                    override fun onCallStateChanged(state: Int) {
                        handleCallState(state, number)
                    }
                }
                telephonyCallback = cb
                tm.registerTelephonyCallback(context.mainExecutor, cb)
            } else {
                val listener = object : PhoneStateListener() {
                    @Deprecated("Deprecated in Java")
                    override fun onCallStateChanged(state: Int, phoneNumber: String?) {
                        handleCallState(state, phoneNumber ?: number)
                    }
                }
                phoneStateListener = listener
                @Suppress("DEPRECATION")
                tm.listen(listener, PhoneStateListener.LISTEN_CALL_STATE)
            }
            Log.d("TelecomModule", "📞 Runtime call-state listener registered for $number")
        } catch (e: Exception) {
            Log.e("TelecomModule", "Failed to register call-state listener: ${e.message}")
        }
    }

    private fun unregisterCallStateListener() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                telephonyCallback?.let { telephonyManager?.unregisterTelephonyCallback(it) }
            } else {
                phoneStateListener?.let {
                    @Suppress("DEPRECATION")
                    telephonyManager?.listen(it, PhoneStateListener.LISTEN_NONE)
                }
            }
        } catch (e: Exception) {
            Log.e("TelecomModule", "Failed to unregister call-state listener: ${e.message}")
        }
        telephonyCallback = null
        phoneStateListener = null
    }

    private fun handleCallState(state: Int, number: String) {
        when (state) {
            TelephonyManager.CALL_STATE_OFFHOOK -> {
                Log.d("TelecomModule", "📞 Runtime state: OFFHOOK")
                lastCallState = state
                sendCallStateEvent("OFFHOOK", number, -1)
                // NOTE: we no longer record via our own mic — on this OS a 3rd-party app
                // only captures silence during a call. Instead we harvest Samsung's own
                // system recording on call end (see harvestSamsungRecording in IDLE).
            }
            TelephonyManager.CALL_STATE_RINGING -> {
                lastCallState = state
                sendCallStateEvent("RINGING", number, -1)
            }
            TelephonyManager.CALL_STATE_IDLE -> {
                // Only an end if we had actually gone off-hook/ringing. The listener
                // also fires IDLE immediately on registration — ignore that one.
                if (lastCallState == TelephonyManager.CALL_STATE_OFFHOOK ||
                    lastCallState == TelephonyManager.CALL_STATE_RINGING) {
                    Log.d("TelecomModule", "📞 Runtime state: IDLE (call ended) — harvesting Samsung recording + reading Call Log")
                    lastCallState = state
                    unregisterCallStateListener()
                    val endedCallId = activeCallId
                    // Harvest Samsung's system call recording (real 2-way audio) and upload it.
                    if (endedCallId != null) {
                        harvestSamsungRecording(endedCallId, lastServerUrl, callStartTime)
                    }
                    // Read the Call Log slightly after IDLE so the system has written the entry.
                    Thread {
                        try { Thread.sleep(1500) } catch (_: InterruptedException) {}
                        val duration = getLastCallDuration(reactApplicationContext, number)
                        Log.d("TelecomModule", "📞 Call Log duration = ${duration}s")
                        Handler(Looper.getMainLooper()).post {
                            sendCallStateEvent("IDLE", number, duration)
                        }
                    }.start()
                } else {
                    lastCallState = state
                }
            }
        }
    }

    // Reads the DURATION (seconds) of the just-ended call from the system Call Log.
    // Scans the most recent entries and picks the one that matches the dialed number
    // (compared by trailing digits, so country-code/formatting differences don't
    // matter) rather than blindly trusting the newest row — an unrelated incoming
    // call landing in the gap would otherwise hijack the duration. Falls back to the
    // newest row if no number matches, and returns -1 if the log can't be read (JS
    // then uses its wall-clock estimate).
    private fun getLastCallDuration(context: Context, dialedNumber: String?): Int {
        if (ActivityCompat.checkSelfPermission(context, Manifest.permission.READ_CALL_LOG) != PackageManager.PERMISSION_GRANTED) {
            return -1
        }
        val wanted = digitsTail(dialedNumber)
        return try {
            context.contentResolver.query(
                CallLog.Calls.CONTENT_URI,
                arrayOf(CallLog.Calls.DURATION, CallLog.Calls.TYPE, CallLog.Calls.DATE, CallLog.Calls.NUMBER),
                null,
                null,
                "${CallLog.Calls.DATE} DESC"
            )?.use { cursor ->
                val durIdx = cursor.getColumnIndexOrThrow(CallLog.Calls.DURATION)
                val numIdx = cursor.getColumnIndexOrThrow(CallLog.Calls.NUMBER)
                var newestDuration = -1
                var scanned = 0
                // Only inspect the 10 most recent rows — the just-ended call is among them.
                while (cursor.moveToNext() && scanned < 10) {
                    scanned++
                    val dur = cursor.getInt(durIdx)
                    if (newestDuration == -1) newestDuration = dur  // remember the first (newest) row
                    val rowTail = digitsTail(cursor.getString(numIdx))
                    if (wanted.isNotEmpty() && rowTail.isNotEmpty() &&
                        (rowTail.endsWith(wanted) || wanted.endsWith(rowTail))) {
                        return@use dur
                    }
                }
                newestDuration
            } ?: -1
        } catch (e: Exception) {
            Log.e("TelecomModule", "Failed to read Call Log: ${e.message}")
            -1
        }
    }

    // Last up-to-7 digits of a phone number (digits only), used for loose matching.
    private fun digitsTail(number: String?): String {
        val digits = number?.filter { it.isDigit() } ?: ""
        return if (digits.length > 7) digits.takeLast(7) else digits
    }

    // ── Samsung call-recording harvest ─────────────────────────────────────
    // Samsung's system dialer records real 2-way call audio (a 3rd-party app can
    // only capture silence). We read its output file after the call and upload it.

    @ReactMethod
    fun hasAllFilesAccess(promise: Promise) {
        val granted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Environment.isExternalStorageManager()
        } else {
            true
        }
        promise.resolve(granted)
    }

    @ReactMethod
    fun requestAllFilesAccess(promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && !Environment.isExternalStorageManager()) {
                val intent = Intent(
                    Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                    Uri.parse("package:${reactApplicationContext.packageName}")
                ).apply { flags = Intent.FLAG_ACTIVITY_NEW_TASK }
                reactApplicationContext.startActivity(intent)
                promise.resolve("REQUESTED")
            } else {
                promise.resolve("ALREADY_GRANTED")
            }
        } catch (e: Exception) {
            promise.reject("ERR", e.message)
        }
    }

    // Opens the Samsung Phone (dialer) app DIRECTLY so the user can enable Record calls
    // (Phone → ⋮ → Settings → Record calls → Auto record calls). We launch explicit Samsung
    // components via try/catch — NOT resolveActivity — so Android never pops an "open with"
    // dialer chooser and we never silently land on the wrong screen. Samsung guards the
    // toggle behind signature permissions, so no third-party app can flip it directly.
    @ReactMethod
    fun openCallRecordingSettings(promise: Promise) {
        val ctx = reactApplicationContext
        val pm = ctx.packageManager
        val candidates: List<Pair<String, () -> Intent?>> = listOf(
            // Samsung Phone (dialer) home — explicit component, opens straight into it.
            "com.samsung.android.dialer/.DialtactsActivity" to {
                Intent().setClassName("com.samsung.android.dialer", "com.samsung.android.dialer.DialtactsActivity")
            },
            // The dialer's own launcher entry (component name can vary across One UI versions).
            "dialer.launch" to { pm.getLaunchIntentForPackage("com.samsung.android.dialer") },
            // In-call UI package as another Samsung fallback.
            "incallui.launch" to { pm.getLaunchIntentForPackage("com.samsung.android.incallui") },
        )
        for ((label, make) in candidates) {
            try {
                val intent = (make() ?: continue).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
                ctx.startActivity(intent) // throws ActivityNotFoundException if not present
                promise.resolve(label)
                return
            } catch (_: ActivityNotFoundException) { /* try next */ }
              catch (_: Exception) { /* try next */ }
        }
        // Fallback: Samsung call-settings screen (a single explicit Samsung activity — still
        // no chooser). Some One UI builds surface Record calls from here.
        try {
            val intent = Intent("android.telecom.action.SHOW_CALL_SETTINGS")
                .apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
            ctx.startActivity(intent)
            promise.resolve("CALL_SETTINGS")
            return
        } catch (_: Exception) { /* fall through */ }
        // Last resort: this app's details page.
        try {
            val intent = Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:${ctx.packageName}")
            ).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
            ctx.startActivity(intent)
            promise.resolve("APP_DETAILS_FALLBACK")
        } catch (e: Exception) {
            promise.reject("NO_SETTINGS", "Could not open Samsung dialer: ${e.message}")
        }
    }

    // Best-effort read of whether Samsung "Auto record calls" is on. The toggle itself is
    // not readable by a third-party app, so we infer from whether recordings actually exist
    // in the system recording folder. Returns fields; JS turns them into a status label.
    //   hasAccess   – All-files access granted (needed to see the folder at all)
    //   dirExists   – the /Recordings/Call folder exists
    //   count       – number of .m4a recordings present
    //   latestMtime – newest recording's modified time (ms), 0 if none
    @ReactMethod
    fun getAutoRecordingStatus(promise: Promise) {
        val result = Arguments.createMap()

        // Authoritative + live: Samsung stores the "Auto record calls" master toggle here
        // and it updates the instant the user flips it. 1 = on, 0 = off, -1 = setting not
        // present (e.g. non-Samsung device — caller then falls back to the folder scan).
        // Reading Settings.System needs no special permission (only writing would).
        val autoRecordSetting = try {
            Settings.System.getInt(reactApplicationContext.contentResolver, "record_calls_automatically_on_off", -1)
        } catch (e: Exception) { -1 }
        result.putInt("autoRecordSetting", autoRecordSetting)

        val hasAccess = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Environment.isExternalStorageManager()
        } else true
        result.putBoolean("hasAccess", hasAccess)

        var dirExists = false
        var count = 0
        var latestMtime = 0L
        if (hasAccess) {
            val dirs = listOf(
                File("/storage/emulated/0/Recordings/Call"),
                File("/storage/emulated/0/Call")
            )
            for (dir in dirs) {
                if (dir.isDirectory) {
                    dirExists = true
                    val files = dir.listFiles { f -> f.isFile && f.name.endsWith(".m4a", true) && f.length() > 0L }
                    if (files != null) {
                        count += files.size
                        val newest = files.maxByOrNull { it.lastModified() }?.lastModified() ?: 0L
                        if (newest > latestMtime) latestMtime = newest
                    }
                }
            }
        }
        result.putBoolean("dirExists", dirExists)
        result.putInt("count", count)
        result.putDouble("latestMtime", latestMtime.toDouble())
        promise.resolve(result)
    }

    // Finds Samsung's recording for the just-ended call and uploads it. Retries for a
    // while because the system writes the file a moment AFTER the call disconnects.
    private fun harvestSamsungRecording(callId: String, serverUrl: String, startedAt: Long) {
        Thread {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && !Environment.isExternalStorageManager()) {
                    Log.w("TelecomModule", "🎙 No All-files access — cannot harvest Samsung recording. Grant it in Settings.")
                    return@Thread
                }

                val dirs = listOf(
                    File("/storage/emulated/0/Recordings/Call"),
                    File("/storage/emulated/0/Call")
                )

                var found: File? = null
                // Up to ~15s of retries; the file appears shortly after hang-up.
                for (attempt in 0 until 10) {
                    try { Thread.sleep(1500) } catch (_: InterruptedException) {}

                    // Only consider files written for THIS call — i.e. modified at/after
                    // the call started (small negative tolerance for clock skew). This
                    // stops a previous call's recording from being re-uploaded when the
                    // new file hasn't landed yet.
                    val candidates = dirs.filter { it.isDirectory }
                        .flatMap { dir -> dir.listFiles { f -> f.isFile && f.name.endsWith(".m4a", true) }?.toList() ?: emptyList() }
                        .filter { it.lastModified() >= startedAt - 5000 && it.length() > 0L }
                        .sortedByDescending { it.lastModified() }

                    if (candidates.isNotEmpty()) {
                        Log.d("TelecomModule", "🎙 Harvest attempt $attempt — candidates (startedAt=$startedAt): " +
                            candidates.joinToString { "${it.name}[mtime=${it.lastModified()},${it.length()}B]" })
                    }

                    found = candidates.firstOrNull()
                    if (found != null) break
                }

                if (found == null) {
                    Log.w("TelecomModule", "🎙 No Samsung recording found for $callId (is auto call recording ON?)")
                    // All-files access IS granted (checked above) yet nothing materialized —
                    // the strongest signal that Samsung "Auto record calls" is OFF. Tell JS
                    // so it can prompt the user to enable it.
                    sendRecordingMissingEvent(callId)
                    return@Thread
                }

                Log.d("TelecomModule", "🎙 Harvested Samsung recording for $callId: ${found.name} " +
                    "(${found.length()} bytes, mtime=${found.lastModified()}, startedAt=$startedAt)")
                // A recording materialized → Samsung "Auto record calls" is ON. Tell JS so
                // the dashboard status reflects reality.
                sendRecordingSavedEvent(callId)
                uploadRecordingFile(found, callId, serverUrl)
            } catch (e: Exception) {
                Log.e("TelecomModule", "🎙 Harvest failed: ${e.message}")
            }
        }.start()
    }

    // Uploads a recording file to the backend. Runs on the caller's background thread.
    // Note: native OkHttp can't resolve the literal host "localhost" (JS/socket.io can),
    // so we normalize it to 127.0.0.1, which works over `adb reverse`.
    private fun uploadRecordingFile(file: File, callId: String, serverUrl: String) {
        val url = serverUrl.replace("localhost", "127.0.0.1")
        if (url.isBlank()) {
            Log.e("TelecomModule", "🎙 No server URL set — cannot upload ${file.name}")
            return
        }
        try {
            val requestBody = file.asRequestBody("audio/mp4".toMediaTypeOrNull())
            val builder = Request.Builder()
                .url("$url/api/calls/$callId/recording")
                .post(requestBody)
                .addHeader("Content-Type", "audio/mp4")
            if (lastAuthToken.isNotBlank()) {
                builder.addHeader("Authorization", "Bearer $lastAuthToken")
            }
            httpClient.newCall(builder.build()).execute().use { response ->
                if (response.isSuccessful) {
                    Log.d("TelecomModule", "🎙 Upload success (${file.name}): ${response.body?.string()}")
                } else {
                    Log.e("TelecomModule", "🎙 Upload failed (${file.name}): ${response.code} ${response.message}")
                }
            }
        } catch (e: Exception) {
            Log.e("TelecomModule", "🎙 Upload error (${file.name}): ${e.message}")
        }
    }

    // ── Speakerphone helper: uses modern API on Android 12+, legacy below ──
    private fun enableSpeakerphone(context: Context, enable: Boolean) {
        val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                // Android 12+ modern API
                if (enable) {
                    val devices = audioManager.availableCommunicationDevices
                    val speaker = devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
                    if (speaker != null) {
                        audioManager.setCommunicationDevice(speaker)
                        Log.d("TelecomModule", "🔊 Speaker set via modern API")
                    }
                } else {
                    audioManager.clearCommunicationDevice()
                }
            } else {
                // Android 11 and below
                @Suppress("DEPRECATION")
                audioManager.mode = AudioManager.MODE_IN_CALL
                @Suppress("DEPRECATION")
                audioManager.isSpeakerphoneOn = enable
                Log.d("TelecomModule", "🔊 Speaker set via legacy API: $enable")
            }
        } catch (e: Exception) {
            Log.e("TelecomModule", "🔊 Speakerphone error: ${e.message}")
        }
    }

    companion object {
        private var instance: TelecomModule? = null
        var activeCallId: String? = null

        fun sendCallStateEvent(state: String, incomingNumber: String?, callLogDuration: Int = -1) {
            val currentInstance = instance ?: return
            val context = currentInstance.reactApplicationContext
            if (context.hasActiveCatalystInstance()) {
                val params: WritableMap = Arguments.createMap().apply {
                    putString("state", state)
                    putString("incomingNumber", incomingNumber ?: "")
                    putString("callId", activeCallId ?: "")
                    putInt("callLogDuration", callLogDuration)
                    putDouble("timestamp", System.currentTimeMillis().toDouble())
                }
                context
                    .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                    .emit("onCallStateChanged", params)
            }
        }

        // Fired when a call ended, All-files access was granted, but no Samsung recording
        // file was ever produced — i.e. "Auto record calls" is almost certainly OFF. JS
        // uses this to prompt the user to enable it.
        fun sendRecordingMissingEvent(callId: String) {
            val currentInstance = instance ?: return
            val context = currentInstance.reactApplicationContext
            if (context.hasActiveCatalystInstance()) {
                val params: WritableMap = Arguments.createMap().apply {
                    putString("callId", callId)
                }
                context
                    .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                    .emit("onRecordingMissing", params)
            }
        }

        // Fired when a Samsung recording WAS found for a just-ended call — i.e. "Auto record
        // calls" is ON. JS uses this to flip the dashboard status to Active.
        fun sendRecordingSavedEvent(callId: String) {
            val currentInstance = instance ?: return
            val context = currentInstance.reactApplicationContext
            if (context.hasActiveCatalystInstance()) {
                val params: WritableMap = Arguments.createMap().apply {
                    putString("callId", callId)
                }
                context
                    .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                    .emit("onRecordingSaved", params)
            }
        }
    }
}
