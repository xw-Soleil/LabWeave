fn main() {
    match std::env::var("CARGO_CFG_TARGET_OS").as_deref() {
        Ok("macos") => {
            println!("cargo:rerun-if-changed=src/flash_macos/native.m");
            cc::Build::new()
                .file("src/flash_macos/native.m")
                .flag("-fobjc-arc")
                .compile("lw_flash_mac");
            for framework in [
                "AppKit",
                "Carbon",
                "ApplicationServices",
                "Vision",
                "ImageIO",
            ] {
                println!("cargo:rustc-link-lib=framework={framework}");
            }
        }
        Ok("linux") => {
            let mut build = cc::Build::new();
            for package in ["gtk+-3.0", "x11", "atspi-2"] {
                let lib = pkg_config::Config::new()
                    .probe(package)
                    .expect("Linux desktop development headers");
                build.includes(lib.include_paths);
            }
            println!("cargo:rerun-if-changed=src/flash_linux/native.c");
            build
                .file("src/flash_linux/native.c")
                .compile("flash_linux");
        }
        _ => {}
    }
    tauri_build::build();
}
