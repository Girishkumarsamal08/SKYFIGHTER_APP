#!/usr/bin/env python3
"""
SKYFIGHTER Production Android Build Script
Compiles Android resources (AAPT2), compiles Java bytecode (javac),
generates Dalvik bytecode (d8), aligns pages (zipalign), and signs
with APK Signature Scheme v2/v3 (apksigner).
"""
import os
import sys
import subprocess
import shutil

def run(cmd, cwd=None):
    env = os.environ.copy()
    java_home = os.environ.get("JAVA_HOME") or "/opt/homebrew/opt/openjdk@17"
    env["JAVA_HOME"] = java_home
    env["PATH"] = f"{java_home}/bin:{env.get('PATH', '')}"
    res = subprocess.run(cmd, cwd=cwd, shell=isinstance(cmd, str), capture_output=True, text=True, env=env)
    if res.returncode != 0:
        print("Command failed:", cmd)
        print("STDOUT:", res.stdout)
        print("STDERR:", res.stderr)
        raise RuntimeError(f"Build failed with exit code {res.returncode}")
    return res

def build():
    script_dir = os.path.dirname(os.path.abspath(__file__))
    app_root = os.path.dirname(script_dir)
    workspace = os.path.dirname(app_root)

    # Toolchain paths
    sdk_dir = os.environ.get("ANDROID_HOME") or "/Users/girishkumarsamal/Library/Android/sdk"
    if not os.path.exists(sdk_dir):
        sdk_dir = "/tmp/android-sdk"
    bt_dir = os.path.join(sdk_dir, "build-tools/34.0.0")
    platform_jar = os.path.join(sdk_dir, "platforms/android-34/android.jar")
    java_home = os.environ.get("JAVA_HOME") or "/opt/homebrew/opt/openjdk@17"
    
    javac = os.path.join(java_home, "bin/javac")
    keytool = os.path.join(java_home, "bin/keytool")
    aapt2 = os.path.join(bt_dir, "aapt2")
    d8 = os.path.join(bt_dir, "d8")
    zipalign = os.path.join(bt_dir, "zipalign")
    apksigner = os.path.join(bt_dir, "apksigner")

    main_dir = os.path.join(script_dir, "app/src/main")
    res_dir = os.path.join(main_dir, "res")
    manifest = os.path.join(main_dir, "AndroidManifest.xml")
    assets_dir = os.path.join(main_dir, "assets")
    java_src = os.path.join(main_dir, "java/com/skyfighter/gcs/MainActivity.java")

    build_dir = os.path.join(script_dir, "build_apk")
    shutil.rmtree(build_dir, ignore_errors=True)
    os.makedirs(build_dir, exist_ok=True)

    print("[1/6] Compiling resources with aapt2...")
    compiled_res = os.path.join(build_dir, "compiled_res.zip")
    run([aapt2, "compile", "--dir", res_dir, "-o", compiled_res])

    print("[2/6] Linking APK and assets...")
    unaligned_apk = os.path.join(build_dir, "unaligned.apk")
    gen_r = os.path.join(build_dir, "gen_r")
    os.makedirs(gen_r, exist_ok=True)
    run([
        aapt2, "link",
        "-I", platform_jar,
        "--manifest", manifest,
        "--rename-manifest-package", "com.skyfighter.gcs",
        "-A", assets_dir,
        "-o", unaligned_apk,
        "--java", gen_r,
        "--min-sdk-version", "26",
        "--target-sdk-version", "34",
        "--version-code", "1",
        "--version-name", "2.0.0",
        "--auto-add-overlay",
        compiled_res
    ])

    print("[3/6] Compiling Java classes...")
    classes_dir = os.path.join(build_dir, "classes")
    os.makedirs(classes_dir, exist_ok=True)
    java_files = [java_src]
    for r, d, f in os.walk(gen_r):
        for file in f:
            if file.endswith(".java"):
                java_files.append(os.path.join(r, file))
    run([javac, "-cp", platform_jar, "-d", classes_dir, "--release", "8"] + java_files)

    print("[4/6] Generating classes.dex with d8...")
    dex_dir = os.path.join(build_dir, "dex")
    os.makedirs(dex_dir, exist_ok=True)
    class_files = []
    for r, d, f in os.walk(classes_dir):
        for file in f:
            if file.endswith(".class"):
                class_files.append(os.path.join(r, file))
    run([d8, "--lib", platform_jar, "--output", dex_dir] + class_files)
    run(["zip", "-uj", unaligned_apk, os.path.join(dex_dir, "classes.dex")])

    print("[5/6] Aligning package with zipalign...")
    aligned_apk = os.path.join(build_dir, "aligned.apk")
    run([zipalign, "-p", "4", unaligned_apk, aligned_apk])
    run([zipalign, "-c", "4", aligned_apk])

    print("[6/6] Signing release APK...")
    ks = os.path.join(script_dir, "keystore/skyfighter.jks")
    if not os.path.exists(ks):
        os.makedirs(os.path.dirname(ks), exist_ok=True)
        run([
            keytool, "-genkeypair", "-v",
            "-keystore", ks,
            "-alias", "skyfighter",
            "-storepass", "skyfighter2026",
            "-keypass", "skyfighter2026",
            "-keyalg", "RSA",
            "-keysize", "2048",
            "-validity", "10000",
            "-dname", "CN=SkyFighter,O=AutonomousUAV,C=IN"
        ])
    
    release_apk = os.path.join(script_dir, "skyfighter.apk")
    run([
        apksigner, "sign",
        "--ks", ks,
        "--ks-pass", "pass:skyfighter2026",
        "--key-pass", "pass:skyfighter2026",
        "--out", release_apk,
        aligned_apk
    ])
    run([apksigner, "verify", "--verbose", release_apk])

    # Copy to web packages for website distribution
    web_pkg = os.path.join(app_root, "web/packages/skyfighter.apk")
    os.makedirs(os.path.dirname(web_pkg), exist_ok=True)
    shutil.copy2(release_apk, web_pkg)
    print(f"\nSUCCESS: Production APK built and signed ({os.path.getsize(release_apk)} bytes)")
    print(f"Location: {release_apk}")
    print(f"Web Package: {web_pkg}")

if __name__ == "__main__":
    build()
