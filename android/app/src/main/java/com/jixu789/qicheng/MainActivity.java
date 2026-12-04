package com.jixu789.qicheng;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.ProgressBar;
import android.widget.Toast;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

/**
 * 启程 · 在线壳。
 * 只做一件事：把线上站点装进一个可控的 WebView，并补齐网页在浏览器里本来就有、
 * 但 WebView 默认没有的能力（文件选择、下载、外链跳系统浏览器、返回键、断网兜底）。
 */
public class MainActivity extends Activity {

    /**
     * 主线路：GitHub Pages 镜像（与 Netlify 主站同一份代码，没有强制徽标）；
     * 备用线路：Cloudflare Pages（同样不带徽标，厂商与 IP 都与主线路不同）。
     * 主线路主文档加载失败时自动切到备用线路，避免单一域名不可达时整个应用打不开。
     */
    private static final String PRIMARY = "https://jixu789.github.io/jobseeker-workbench/";
    private static final String FALLBACK = "https://qicheng-workbench-afb.pages.dev/";
    private static final String PAGES_HOST = "jixu789.github.io";
    private static final String PAGES_PATH = "/jobseeker-workbench/";
    private static final String CF_HOST = "qicheng-workbench-afb.pages.dev";
    private static final int REQ_FILE = 1001;

    private WebView web;
    private ProgressBar bar;
    private View errorBox;
    private ValueCallback<Uri[]> fileCallback;
    private long lastBackAt = 0L;
    /** 当前正在加载的地址，重试时用它而不是固定的首页常量 */
    private String currentUrl = PRIMARY;
    /** 本次启动是否已经尝试过备用线路，避免反复横跳 */
    private boolean triedFallback = false;
    private boolean onFallback = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        web = findViewById(R.id.web);
        bar = findViewById(R.id.bar);
        errorBox = findViewById(R.id.error_box);
        findViewById(R.id.retry).setOnClickListener(v -> {
            errorBox.setVisibility(View.GONE);
            if (onFallback) {
                web.loadUrl(FALLBACK);
            } else {
                triedFallback = false;
                web.loadUrl(PRIMARY);
            }
        });

        setupWebView();
        web.loadUrl(PRIMARY);
    }

    private void setupWebView() {
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setUserAgentString(s.getUserAgentString() + " QichengApp/2.7.2");

        // 本地数据（岗位 / 简历 / Key 密文）留在 WebView 自己的存储里，退出应用不丢
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);

        // 便于本地用 chrome://inspect 调试；不涉及远程调试端口，发布版保留无安全影响
        WebView.setWebContentsDebuggingEnabled(true);
        web.addJavascriptInterface(new Bridge(), "QichengAndroid");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return route(request.getUrl());
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                currentUrl = url;
                bar.setVisibility(View.VISIBLE);
                errorBox.setVisibility(View.GONE);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                bar.setVisibility(View.GONE);
                injectBlobDownloadShim();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                // 只处理主文档失败；子资源失败（如图片 CDN）不应该挡住整个界面
                if (!request.isForMainFrame()) return;
                // 主线路第一次失败：自动切备用线路，不再让用户面对一张错误页
                if (!triedFallback && !onFallback) {
                    triedFallback = true;
                    onFallback = true;
                    toast("主线路打不开，已切到备用线路");
                    web.loadUrl(FALLBACK);
                    return;
                }
                errorBox.setVisibility(View.VISIBLE);
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                bar.setProgress(newProgress);
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                if (fileCallback != null) {
                    fileCallback.onReceiveValue(null);
                }
                fileCallback = callback;
                try {
                    startActivityForResult(params.createIntent(), REQ_FILE);
                    return true;
                } catch (ActivityNotFoundException e) {
                    fileCallback = null;
                    toast("没有可用的文件选择器");
                    return false;
                }
            }
        });

        // http(s) 下载交给系统下载器；blob: 由页内 shim 转成 base64 再落盘
        web.setDownloadListener((url, userAgent, contentDisposition, mimeType, contentLength) -> {
            if (url == null || url.startsWith("blob:")) return;
            if (Build.VERSION.SDK_INT < 29) {
                openExternal(Uri.parse(url));
                return;
            }
            try {
                String name = android.webkit.URLUtil.guessFileName(url, contentDisposition, mimeType);
                DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
                req.setMimeType(mimeType);
                req.addRequestHeader("User-Agent", userAgent);
                req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
                DownloadManager dm = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
                dm.enqueue(req);
                toast("已开始下载：" + name);
            } catch (Exception e) {
                openExternal(Uri.parse(url));
            }
        });
    }

    /** 站内链接留在 WebView，站外链接交给系统浏览器；电话 / 邮件同理 */
    private boolean route(Uri uri) {
        if (isInternal(uri)) return false;
        openExternal(uri);
        return true;
    }

    /** 只把两条自有线路当站内；同主机的其他仓库页面、第三方站点都按外链处理 */
    private boolean isInternal(Uri uri) {
        if (uri == null) return false;
        String scheme = uri.getScheme() == null ? "" : uri.getScheme();
        if (!"http".equals(scheme) && !"https".equals(scheme)) return false;
        String host = uri.getHost() == null ? "" : uri.getHost();
        String path = uri.getPath() == null ? "/" : uri.getPath();
        if (PAGES_HOST.equals(host)) return path.startsWith(PAGES_PATH);
        return CF_HOST.equals(host);
    }

    private void openExternal(Uri uri) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, uri);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (ActivityNotFoundException e) {
            toast("没有可以打开这个链接的应用");
        }
    }

    /**
     * 站点导出备份走的是 Blob + a[download]，WebView 不会触发 DownloadListener。
     * 这里只拦截 blob 链接的点击，转成 base64 交给原生落盘，其余点击行为不变。
     */
    private void injectBlobDownloadShim() {
        if (!isInternal(Uri.parse(web.getUrl() == null ? "" : web.getUrl()))) return;
        String js = "(function(){if(window.__qcDlShim)return;window.__qcDlShim=1;"
                + "var oc=HTMLAnchorElement.prototype.click;"
                + "HTMLAnchorElement.prototype.click=function(){"
                + "try{var h=this.href||'';if(h.indexOf('blob:')===0&&this.download){"
                + "var name=this.download;"
                + "fetch(h).then(function(r){return r.blob();}).then(function(b){"
                + "var fr=new FileReader();fr.onload=function(){"
                + "var s=String(fr.result);"
                + "QichengAndroid.saveBase64(name,b.type||'application/octet-stream',s.slice(s.indexOf(',')+1));"
                + "};fr.readAsDataURL(b);});return;}}catch(e){}"
                + "return oc.apply(this,arguments);};})();";
        web.evaluateJavascript(js, null);
    }

    /** 页面 JS 与原生之间的最小接口：只做「把一段字节存到下载目录」和「弹个提示」 */
    private class Bridge {
        @JavascriptInterface
        public void saveBase64(String name, String mime, String base64) {
            try {
                byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                String path = saveBytes(name, mime, bytes);
                toast(path == null ? "保存失败" : "已保存到 " + path);
            } catch (Exception e) {
                toast("保存失败：" + e.getMessage());
            }
        }

        @JavascriptInterface
        public void toast(final String msg) {
            runOnUiThread(() -> Toast.makeText(MainActivity.this, msg, Toast.LENGTH_SHORT).show());
        }
    }

    private String saveBytes(String name, String mime, byte[] bytes) {
        String safe = name == null || name.trim().isEmpty() ? "qicheng-export" : name.replaceAll("[\\\\/:*?\"<>|]", "_");
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues v = new ContentValues();
                v.put(MediaStore.Downloads.DISPLAY_NAME, safe);
                v.put(MediaStore.Downloads.MIME_TYPE, mime == null ? "application/octet-stream" : mime);
                v.put(MediaStore.Downloads.IS_PENDING, 1);
                Uri item = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                if (item == null) return null;
                try (OutputStream os = getContentResolver().openOutputStream(item)) {
                    if (os == null) return null;
                    os.write(bytes);
                }
                v.clear();
                v.put(MediaStore.Downloads.IS_PENDING, 0);
                getContentResolver().update(item, v, null, null);
                return "下载/" + safe;
            }
            File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            if (dir == null) return null;
            if (!dir.exists() && !dir.mkdirs()) return null;
            File out = new File(dir, safe);
            try (FileOutputStream fos = new FileOutputStream(out)) {
                fos.write(bytes);
            }
            return out.getAbsolutePath();
        } catch (Exception e) {
            return null;
        }
    }

    private void toast(final String msg) {
        runOnUiThread(() -> Toast.makeText(this, msg, Toast.LENGTH_SHORT).show());
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) {
            web.goBack();
            return;
        }
        long now = System.currentTimeMillis();
        if (now - lastBackAt < 2000) {
            super.onBackPressed();
            return;
        }
        lastBackAt = now;
        toast("再按一次退出");
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE) {
            if (fileCallback == null) return;
            Uri[] result = null;
            if (resultCode == RESULT_OK && data != null) {
                if (data.getData() != null) {
                    result = new Uri[]{data.getData()};
                } else if (data.getClipData() != null) {
                    int n = data.getClipData().getItemCount();
                    result = new Uri[n];
                    for (int i = 0; i < n; i++) {
                        result[i] = data.getClipData().getItemAt(i).getUri();
                    }
                }
            }
            fileCallback.onReceiveValue(result);
            fileCallback = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            web.removeJavascriptInterface("QichengAndroid");
            web.destroy();
        }
        super.onDestroy();
    }

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }
}
