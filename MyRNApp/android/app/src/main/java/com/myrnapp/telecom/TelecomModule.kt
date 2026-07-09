package com.myrnapp.telecom

import android.Manifest
import android.app.role.RoleManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.MediaRecorder
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.telecom.TelecomManager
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
        val context = reactApplicationContext

        if (ActivityCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            promise.reject("PERMISSION_DENIED", "RECORD_AUDIO permission is not granted")
            return
        }

        if (isRecording) {
            promise.reject("ALREADY_RECORDING", "A recording session is already active")
            return
        }

        val file = File(context.cacheDir, "recording_${callId}.mp4")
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
                isRecording = true
                Log.d("TelecomModule", "🎙 Recording started: $recordingPath")

                Handler(Looper.getMainLooper()).post {
                    val response = Arguments.createMap().apply {
                        putString("path", recordingPath)
                        putBoolean("success", true)
                    }
                    promise.resolve(response)
                }
            } catch (e: Exception) {
                Log.e("TelecomModule", "🎙 Recording failed: ${e.message}")
                isRecording = false
                mediaRecorder = null
                Handler(Looper.getMainLooper()).post {
                    promise.reject("RECORD_ERROR", "Failed to start recording: ${e.message}")
                }
            }
        }.start()
    }

    @ReactMethod
    fun stopRecording(serverUrl: String, promise: Promise) {
        if (!isRecording || mediaRecorder == null) {
            val response = Arguments.createMap().apply {
                putBoolean("success", false)
                putString("message", "No active recording to stop")
            }
            promise.resolve(response)
            return
        }

        try {
            mediaRecorder?.apply {
                stop()
                release()
            }
            mediaRecorder = null
            isRecording = false

            // ── Reset audio routing back to normal after call ends
            enableSpeakerphone(reactApplicationContext, false)
            val audioManager = reactApplicationContext.getSystemService(Context.AUDIO_SERVICE) as AudioManager
            audioManager.mode = AudioManager.MODE_NORMAL
            
            val localPath = recordingPath
            recordingPath = null
            
            if (localPath == null) {
                promise.reject("FILE_ERROR", "Recording path is null")
                return
            }

            val file = File(localPath)
            if (!file.exists()) {
                promise.reject("FILE_ERROR", "Recorded file does not exist at: $localPath")
                return
            }

            Log.d("TelecomModule", "🎙 Uploading recording: $localPath (${file.length()} bytes)")
            val callId = activeCallId ?: "UNKNOWN"

            // Upload on background thread
            Thread {
                try {
                    val client = OkHttpClient()
                    val requestBody = file.asRequestBody("audio/mp4".toMediaTypeOrNull())
                    val request = Request.Builder()
                        .url("$serverUrl/api/calls/$callId/recording")
                        .post(requestBody)
                        .addHeader("Content-Type", "audio/mp4")
                        .build()

                    client.newCall(request).execute().use { response ->
                        if (!response.isSuccessful) {
                            Log.e("TelecomModule", "🎙 Upload failed: ${response.code}")
                            Handler(Looper.getMainLooper()).post {
                                promise.reject("UPLOAD_FAILED", "Server error: ${response.code} ${response.message}")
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
                            promise.resolve(result)
                        }
                    }
                } catch (e: IOException) {
                    Handler(Looper.getMainLooper()).post {
                        promise.reject("UPLOAD_FAILED", "Network error: ${e.message}")
                    }
                } catch (e: Exception) {
                    Handler(Looper.getMainLooper()).post {
                        promise.reject("UPLOAD_FAILED", "Upload error: ${e.message}")
                    }
                }
            }.start()

        } catch (e: java.lang.Exception) {
            Log.e("TelecomModule", "🎙 stopRecording error: ${e.message}")
            mediaRecorder = null
            isRecording = false
            promise.reject("STOP_RECORD_ERROR", "Failed to stop recording: ${e.message}")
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

        fun sendCallStateEvent(state: String, incomingNumber: String?) {
            val currentInstance = instance ?: return
            val context = currentInstance.reactApplicationContext
            if (context.hasActiveCatalystInstance()) {
                val params: WritableMap = Arguments.createMap().apply {
                    putString("state", state)
                    putString("incomingNumber", incomingNumber ?: "")
                    putString("callId", activeCallId ?: "")
                    putDouble("timestamp", System.currentTimeMillis().toDouble())
                }
                context
                    .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                    .emit("onCallStateChanged", params)
            }
        }
    }
}
