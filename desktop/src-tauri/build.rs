fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=src/system_notification.m");
        let object = format!(
            "{}/system_notification.o",
            std::env::var("OUT_DIR").unwrap()
        );
        let arch = match std::env::var("CARGO_CFG_TARGET_ARCH").unwrap().as_str() {
            "aarch64" => "arm64",
            "x86_64" => "x86_64",
            other => panic!("Unsupported macOS architecture {other}"),
        };
        let status = std::process::Command::new("xcrun")
            .args([
                "clang",
                "-arch",
                arch,
                "-fobjc-arc",
                "-fblocks",
                "-c",
                "src/system_notification.m",
                "-o",
                &object,
            ])
            .status()
            .expect("Xcode command line tools are required for macOS notifications");
        assert!(status.success(), "Failed to build macOS notifications");
        println!("cargo:rustc-link-arg={object}");
        println!("cargo:rustc-link-lib=framework=UserNotifications");
        println!("cargo:rustc-link-lib=framework=Foundation");

        // Also prepare the helper for clean cargo builds outside the Tauri CLI.
        let package = "../island-swift";
        let profile = std::env::var("PROFILE").unwrap();
        println!("cargo:rerun-if-changed={package}/Sources");
        println!("cargo:rerun-if-changed={package}/Package.swift");
        let status = std::process::Command::new("swift")
            .args(["build", "--package-path", package, "-c", &profile])
            .status()
            .expect("Swift is required for the macOS island");
        assert!(status.success(), "Failed to build the macOS island");
        std::fs::create_dir_all("target/island").unwrap();
        std::fs::copy(
            format!("{package}/.build/{profile}/TokenNetIsland"),
            "target/island/TokenNetIsland",
        )
        .expect("Failed to stage the macOS island");
        for asset in ["tokentier-logo-mark.png", "tokentier-wordmark.png"] {
            std::fs::copy(
                format!("{package}/Sources/TokenNetIsland/Resources/{asset}"),
                format!("target/island/{asset}"),
            )
            .expect("Failed to stage the macOS island artwork");
        }
    }
    tauri_build::build()
}
