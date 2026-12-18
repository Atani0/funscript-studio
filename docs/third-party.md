# Funscript Studio — third-party notices / 第三方组件

The public 6.0 preview distributes source code only. The Windows binary paths and checksums below describe a local reference build, not a downloadable binary release.

本次 6.0 公开预览只分发源码。以下二进制路径和散列对应本地参考构建，并非公开发布附件。

Funscript Studio source is distributed under the MIT license. Bundled components retain their own licenses. The Windows archive includes notices in these paths (relative to the extracted directory). Keep them with the distribution.

- Studio, React, React DOM, Scheduler: resources/app/notices/
- Electron and Chromium: LICENSE and LICENSES.chromium.html
- Python: resources/app/python/LICENSE.txt. NumPy and OpenCV: license files in resources/app/python/Lib/site-packages/ and their .dist-info directories.
- Node dependencies including the serial bindings and Koffi: resources/app/node_modules/ (see individual package directories and the project lockfiles).
- FFmpeg runs as a separate executable, distributed unmodified using ffmpeg-static 5.2.0 (release b6.0). The bundled Windows executable reports FFmpeg 6.0 essentials from www.gyan.dev, GPL version 3 or later. See resources/app/node_modules/ffmpeg-static/LICENSE. Run that directory's ffmpeg.exe -version for its full build configuration and ffmpeg.exe -L for license information.
  - Windows binary distribution: https://github.com/eugeneware/ffmpeg-static/releases/tag/b6.0
  - Windows build provider and source information: https://www.gyan.dev/ffmpeg/builds/
  - FFmpeg 6.0 upstream source: https://ffmpeg.org/releases/ffmpeg-6.0.tar.xz

项目代码采用 MIT 许可证。便携包所含组件沿用各自许可证；组件目录和 FFmpeg 版本、来源及许可文件位置见上方列表。

## FFmpeg · Windows x64 reference build

SHA-256 (ffmpeg.exe): `e9fd5e711debab9d680955fc1e38a2c1160fd280b144476cc3f62bc43ef49db1`

```text
ffmpeg version 6.0-essentials_build-www.gyan.dev Copyright (c) 2000-2023 the FFmpeg developers
built with gcc 12.2.0 (Rev10, Built by MSYS2 project)
configuration: --enable-gpl --enable-version3 --enable-static --disable-w32threads --disable-autodetect --enable-fontconfig --enable-iconv --enable-gnutls --enable-libxml2 --enable-gmp --enable-bzlib --enable-lzma --enable-zlib --enable-libsrt --enable-libssh --enable-libzmq --enable-avisynth --enable-sdl2 --enable-libwebp --enable-libx264 --enable-libx265 --enable-libxvid --enable-libaom --enable-libopenjpeg --enable-libvpx --enable-mediafoundation --enable-libass --enable-libfreetype --enable-libfribidi --enable-libvidstab --enable-libvmaf --enable-libzimg --enable-amf --enable-cuda-llvm --enable-cuvid --enable-ffnvcodec --enable-nvdec --enable-nvenc --enable-d3d11va --enable-dxva2 --enable-libvpl --enable-libgme --enable-libopenmpt --enable-libopencore-amrwb --enable-libmp3lame --enable-libtheora --enable-libvo-amrwbenc --enable-libgsm --enable-libopencore-amrnb --enable-libopus --enable-libspeex --enable-libvorbis --enable-librubberband
libavutil      58.  2.100 / 58.  2.100
libavcodec     60.  3.100 / 60.  3.100
libavformat    60.  3.100 / 60.  3.100
libavdevice    60.  1.100 / 60.  1.100
libavfilter     9.  3.100 /  9.  3.100
libswscale      7.  1.100 /  7.  1.100
libswresample   4. 10.100 /  4. 10.100
libpostproc    57.  1.100 / 57.  1.100
```

This identifies the reference binary, not a complete source distribution. The upstream FFmpeg archive alone does not describe the included external libraries or their builds. Before redistribution, verify corresponding source availability for this exact build, including applicable dependencies and build scripts. See [GPLv3 §6](https://www.gnu.org/licenses/gpl-3.0.html#section6) and [FFmpeg's legal information](https://ffmpeg.org/legal.html).
