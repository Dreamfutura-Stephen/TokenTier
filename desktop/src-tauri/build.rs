fn main() {
    #[cfg(target_os = "macos")]
    {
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
