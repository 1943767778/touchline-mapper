package com.touchline.companion;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;

import java.io.File;
import java.io.FileNotFoundException;

/** 为更新下载目录里的 APK 授予临时读取权限，供系统安装器打开。 */
public class ApkFileProvider extends ContentProvider {
    public static final String AUTHORITY = "com.touchline.companion.fileprovider";

    public static Uri uriFor(File file) {
        return new Uri.Builder().scheme("content").authority(AUTHORITY)
                .appendPath("apk").appendPath(file.getName()).build();
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        String name = uri.getLastPathSegment();
        if (name == null || name.contains("/") || name.contains("..") || name.contains("\\")) {
            throw new FileNotFoundException("非法文件名");
        }
        Context c = getContext();
        if (c == null) throw new FileNotFoundException();
        File file = new File(new File(c.getCacheDir(), "updates"), name);
        if (!file.exists()) throw new FileNotFoundException(file.getAbsolutePath());
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public String getType(Uri uri) {
        return "application/vnd.android.package-archive";
    }

    @Override
    public Cursor query(Uri uri, String[] p, String s, String[] sa, String so) { return null; }

    @Override
    public Uri insert(Uri uri, ContentValues v) { return null; }

    @Override
    public int delete(Uri uri, String s, String[] sa) { return 0; }

    @Override
    public int update(Uri uri, ContentValues v, String s, String[] sa) { return 0; }
}
