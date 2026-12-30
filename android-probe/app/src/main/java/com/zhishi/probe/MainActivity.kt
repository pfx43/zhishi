package com.zhishi.probe

import android.annotation.SuppressLint
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.MediaStore
import android.util.Log
import android.view.View
import android.webkit.CookieManager
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.chaquo.python.Python
import com.chaquo.python.android.AndroidPlatform
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.Future
import org.json.JSONObject

/**
 * 竹渐 Android 壳：本地后端和 WebView 首屏就绪后，移除原生启动画面。
 *
 * 流程：
 * 1. Python.start() + import server
 * 2. server.start_in_thread() 在后台线程起 uvicorn（127.0.0.1:17777）
 * 3. 轮询 /health 直到通
 * 4. WebView 加载 http://127.0.0.1:17777 —— 页面就是后端托管的 dist，
 *    同源，所以登录 / 写操作 / 上传全部照常（和现在的远程壳一个原理）
 */
class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var startupCover: View
    private val main = Handler(Looper.getMainLooper())
    private val startupBegan = SystemClock.elapsedRealtime()
    private val startupDeadline = startupBegan + STARTUP_TIMEOUT_MS
    @Volatile private var startupResolved = false
    private var backendTask: Future<*>? = null
    private val startupTimeout = Runnable { showStartupError("启动超时") }
    private val firstScreenProbe = Runnable { waitForFirstScreen() }

    /** WebView 的 <input type="file"> 回调（onShowFileChooser 里存，onActivityResult 里用） */
    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null
    /** 拍照上传（capture="environment"）对应的临时照片 URI */
    private var pendingCameraUri: Uri? = null
    /** Android 自动更新：检查清单、下载 APK、调起安装器（UpdateBridge 同模块访问） */
    internal lateinit var updater: AppUpdater

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        val splash = installSplashScreen()
        super.onCreate(savedInstanceState)
        // 原生遮罩接住系统启动屏，WebView 可在遮罩下渲染首屏。
        splash.setOnExitAnimationListener { it.remove() }

        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            // 本地回环是 http，需要放行明文（manifest 里也开了 usesCleartextTraffic）
            settings.mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            webViewClient = object : WebViewClient() {
                override fun onPageCommitVisible(view: WebView, url: String) {
                    if (!startupResolved && url == APP_URL) {
                        main.removeCallbacks(firstScreenProbe)
                        main.post(firstScreenProbe)
                    }
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    // 页面就绪后注入 window.zhishi 更新桥（UpdateCard 读取）
                    injectUpdateShim()
                }

                override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                    if (request.isForMainFrame) showStartupError("首屏加载失败，WebView 错误码 ${error.errorCode}")
                }

                override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, error: WebResourceResponse) {
                    if (request.isForMainFrame) showStartupError("首屏加载失败，HTTP ${error.statusCode}")
                }
            }
            // WebView 默认不支持 <input type="file">：不实现 onShowFileChooser 的话，
            // 前端「上传资料」点下去毫无反应（fileInputRef.click() 被静默忽略）。
            webChromeClient = object : WebChromeClient() {
                // 把前端 console 打到 logcat：排查「流式没输出」这类问题时，
                // 没有它就只能靠猜（前端报错在 WebView 里是看不见的）。
                override fun onConsoleMessage(msg: android.webkit.ConsoleMessage): Boolean {
                    Log.i(TAG, "webview console [${msg.messageLevel()}] ${msg.message()} @${msg.lineNumber()}")
                    return true
                }

                override fun onShowFileChooser(
                    webView: WebView?,
                    filePathCallback: ValueCallback<Array<Uri>>?,
                    fileChooserParams: FileChooserParams?,
                ): Boolean {
                    fileChooserCallback?.onReceiveValue(null)
                    fileChooserCallback = filePathCallback
                    pendingCameraUri = null

                    // <input type="file" accept="image/*" capture="environment">：
                    // Android WebView 的 createIntent() 默认忽略 isCaptureEnabled，直接弹文件选择器；
                    // 这里显式识别 capture 标记并调起系统相机拍照。
                    if (fileChooserParams?.isCaptureEnabled == true) {
                        val cameraIntent = createCameraCaptureIntent()
                        if (cameraIntent != null) {
                            try {
                                @Suppress("DEPRECATION")
                                startActivityForResult(cameraIntent, CAMERA_CAPTURE_REQUEST)
                                return true
                            } catch (e: Exception) {
                                Log.w(TAG, "调起系统相机失败，回退到文件选择器", e)
                                pendingCameraUri = null
                            }
                        }
                    }

                    val intent = fileChooserParams?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "*/*"
                    }
                    return try {
                        @Suppress("DEPRECATION")
                        startActivityForResult(intent, FILE_CHOOSER_REQUEST)
                        true
                    } catch (e: Exception) {
                        Log.w(TAG, "打开文件选择器失败", e)
                        fileChooserCallback = null
                        false
                    }
                }
            }
        }

        // 登录态靠 Set-Cookie: zhishi_session 维持。WebView 默认接受 cookie，
        // 但「进程内 cookie 同步 + 持久化」必须显式打开，否则：
        //   POST /auth/zhixu/login 返回 200 且带 Set-Cookie，
        //   紧接着的 GET /auth/status 却不带 Cookie
        //   → 前端判定「云端登录成功，但本地会话没建立」。
        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(webView, true)
        }

        // Android 自动更新桥：native 方法同步返回 JSON，assets/update-bridge.js 负责包成 Promise
        updater = AppUpdater(applicationContext)
        updater.onStateChanged = { state -> pushUpdateState(state) }
        webView.addJavascriptInterface(UpdateBridge(this), "ZhishiAndroidNative")

        // Android 15+ 强制 edge-to-edge：应用全屏绘制，内容会顶到状态栏/导航栏下面。
        // setDecorFitsSystemWindows(true) 在 API 35+ 已失效，只能自己吃 insets。
        //
        // 沉浸式：隐藏**状态栏**（顶部时间/电量），保留导航栏（底部手势条）。
        // 用户从屏幕顶部下滑时状态栏临时出现（BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE）。
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowInsetsControllerCompat(window, window.decorView).apply {
            hide(WindowInsetsCompat.Type.statusBars())
            systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }

        // WebView 只避开「刘海 / 挖孔」和「导航栏」：
        // 状态栏已隐藏，systemBars().top 会是 0，但 displayCutout 仍是真实高度，
        // 取两者最大值才不会让内容钻到摄像头下面。
        ViewCompat.setOnApplyWindowInsetsListener(webView) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            val cutout = insets.getInsets(WindowInsetsCompat.Type.displayCutout())
            view.setPadding(
                maxOf(bars.left, cutout.left),
                maxOf(bars.top, cutout.top),
                maxOf(bars.right, cutout.right),
                maxOf(bars.bottom, cutout.bottom),
            )
            insets
        }

        val content = layoutInflater.inflate(R.layout.activity_main, null) as FrameLayout
        startupCover = content.findViewById(R.id.startup_cover)
        content.findViewById<View>(R.id.startup_retry).setOnClickListener { recreate() }
        webView.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        content.addView(webView, 0, FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT,
        ))
        setContentView(content)
        main.postDelayed(startupTimeout, (startupDeadline - SystemClock.elapsedRealtime()).coerceAtLeast(0))

        // 同进程内串行启动，避免重试时并发初始化模型或 Python。
        backendTask = backendExecutor.submit {
            if (startupResolved || SystemClock.elapsedRealtime() >= startupDeadline) return@submit
            try {
                if (!backendResponds()) {
                    if (!Python.isStarted()) {
                        // rag.py 导入时决定检索模式，模型初始化必须在它之前。
                        runCatching { OnnxEmbedder.init(applicationContext) }
                            .onFailure { Log.w(TAG, "语义检索初始化失败，使用关键词检索", it) }
                        logStartup("模型阶段完成")
                        if (startupResolved || SystemClock.elapsedRealtime() >= startupDeadline) return@submit
                        Python.start(AndroidPlatform(applicationContext))
                    }
                    Python.getInstance().getModule("server").callAttr("start_in_thread")
                    logStartup("Python 服务线程已启动")
                }
                while (!startupResolved && SystemClock.elapsedRealtime() < startupDeadline) {
                    if (backendResponds()) {
                        logStartup("本地服务就绪")
                        main.post {
                            if (!startupResolved && !isDestroyed) {
                                webView.loadUrl(APP_URL)
                                scheduleUpdateChecks()
                            }
                        }
                        return@submit
                    }
                    Thread.sleep(150)
                }
            } catch (e: Exception) {
                Log.e(TAG, "本地服务启动失败", e)
                main.post { showStartupError("本地服务启动失败") }
            }
        }
    }

    private fun createCameraCaptureIntent(): Intent? {
        return try {
            val cameraDir = File(cacheDir, "camera").apply { mkdirs() }
            val photoFile = File.createTempFile("capture_", ".jpg", cameraDir)
            val uri = FileProvider.getUriForFile(
                this,
                "${applicationContext.packageName}.fileprovider",
                photoFile,
            )
            val intent = Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
                putExtra(MediaStore.EXTRA_OUTPUT, uri)
                addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            if (intent.resolveActivity(packageManager) == null) return null
            pendingCameraUri = uri
            intent
        } catch (e: Exception) {
            Log.w(TAG, "创建拍照 Intent 失败", e)
            null
        }
    }

    /**
     * 文件选择器 / 系统相机回来了：把结果交回 WebView（否则 `<input type="file">` 永远等不到值）。
     */
    @Deprecated("WebView 的文件选择仍走 startActivityForResult")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode == CAMERA_CAPTURE_REQUEST) {
            val captured = if (resultCode == RESULT_OK) pendingCameraUri else null
            fileChooserCallback?.onReceiveValue(if (captured != null) arrayOf(captured) else null)
            fileChooserCallback = null
            pendingCameraUri = null
            return
        }
        if (requestCode == FILE_CHOOSER_REQUEST) {
            val result = if (resultCode == RESULT_OK && data != null) {
                WebChromeClient.FileChooserParams.parseResult(resultCode, data)
            } else {
                null
            }
            fileChooserCallback?.onReceiveValue(result)
            fileChooserCallback = null
            return
        }
        super.onActivityResult(requestCode, resultCode, data)
    }

    private fun backendResponds(): Boolean {
        val connection = URL("${APP_URL}health").openConnection() as HttpURLConnection
        return try {
            connection.connectTimeout = 500
            connection.readTimeout = 500
            connection.responseCode == HttpURLConnection.HTTP_OK
        } catch (_: IOException) {
            false
        } finally {
            connection.disconnect()
        }
    }

    private fun waitForFirstScreen() {
        if (startupResolved || isDestroyed) return
        // 等 React 路由提交，跳过鉴权判定的临时页，再等 WebView 像素可绘制。
        webView.evaluateJavascript(FIRST_SCREEN_READY) { ready ->
            if (startupResolved || isDestroyed) return@evaluateJavascript
            if (ready != "true") {
                main.postDelayed(firstScreenProbe, 50)
                return@evaluateJavascript
            }

            webView.postVisualStateCallback(0L, object : WebView.VisualStateCallback() {
                override fun onComplete(requestId: Long) {
                    if (startupResolved || isDestroyed) return
                    startupResolved = true
                    main.removeCallbacks(startupTimeout)
                    logStartup("首屏可以绘制")
                    startupCover.animate().alpha(0f).setDuration(150).withEndAction {
                        startupCover.visibility = View.GONE
                        webView.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
                        reportFullyDrawn()
                    }.start()
                }
            })
        }
    }

    private fun showStartupError(reason: String) {
        if (startupResolved || isDestroyed) return
        startupResolved = true
        main.removeCallbacks(startupTimeout)
        main.removeCallbacks(firstScreenProbe)
        backendTask?.cancel(false)
        webView.stopLoading()
        Log.w(TAG, "$reason（${SystemClock.elapsedRealtime() - startupBegan} ms）")
        startupCover.findViewById<View>(R.id.startup_mark).visibility = View.GONE
        startupCover.findViewById<View>(R.id.startup_error).visibility = View.VISIBLE
        startupCover.findViewById<View>(R.id.startup_error_title)
            .announceForAccessibility(getString(R.string.startup_error))
    }

    private fun logStartup(phase: String) {
        Log.i(TAG, "$phase（启动后 ${SystemClock.elapsedRealtime() - startupBegan} ms）")
    }

    override fun onResume() {
        super.onResume()
        if (!::updater.isInitialized) return
        // 从「允许安装未知应用」设置页返回：已授权则继续调起系统安装器
        val result = updater.resumeInstallIfPending(this) ?: return
        Log.i(TAG, "resume install: $result")
        if (!result.optBoolean("ok", false)) {
            Toast.makeText(this, result.optString("message", "无法安装更新"), Toast.LENGTH_LONG).show()
        }
    }

    /** 启动就绪后延迟 5 秒自动检查一次，之后每 6 小时检查一次。 */
    private fun scheduleUpdateChecks() {
        main.removeCallbacks(autoUpdateCheck)
        main.postDelayed(autoUpdateCheck, AppUpdater.UPDATE_INITIAL_DELAY_MS)
    }

    private val autoUpdateCheck = object : Runnable {
        override fun run() {
            if (!::updater.isInitialized) return
            updater.check()
            main.postDelayed(this, AppUpdater.UPDATE_CHECK_INTERVAL_MS)
        }
    }

    /** 注入 assets/update-bridge.js：把 window.ZhishiAndroidNative 包装成 window.zhishi。 */
    private fun injectUpdateShim() {
        val js = try {
            assets.open("update-bridge.js").bufferedReader(Charsets.UTF_8).use { it.readText() }
        } catch (e: Exception) {
            Log.w(TAG, "读取 update-bridge.js 失败", e)
            return
        }
        webView.evaluateJavascript(js, null)
    }

    /** 把更新状态变化推给前端（UpdateCard 通过 onUpdateStatus 订阅）。 */
    private fun pushUpdateState(state: JSONObject) {
        if (isFinishing || isDestroyed) return
        main.post {
            if (isFinishing || isDestroyed) return@post
            webView.evaluateJavascript(
                "window.__zhishiAndroidPush && window.__zhishiAndroidPush($state);",
                null,
            )
        }
    }

    override fun onDestroy() {
        startupResolved = true
        backendTask?.cancel(false)
        main.removeCallbacksAndMessages(null)
        startupCover.animate().cancel()
        (webView.parent as? FrameLayout)?.removeView(webView)
        webView.destroy()
        super.onDestroy()
    }

    companion object {
        private const val TAG = "zhishi-android"
        private const val APP_URL = "http://127.0.0.1:17777/"
        private const val STARTUP_TIMEOUT_MS = 90_000L
        private const val FIRST_SCREEN_READY = """
            document.querySelector('#root main') !== null &&
            document.querySelector('[data-android-startup-pending]') === null
        """
        private val backendExecutor = Executors.newSingleThreadExecutor()

        /** WebView <input type="file"> 的选择请求码 */
        private const val FILE_CHOOSER_REQUEST = 1001
        /** WebView <input capture> 的系统相机拍照请求码 */
        private const val CAMERA_CAPTURE_REQUEST = 1002
    }
}
