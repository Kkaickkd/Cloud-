Browser end-to-end test of the city inside the real game (server + SQLite + UI + WebGL).

    mkdir work && cd work && cp ../tools/city/test/*.mjs . && mkdir shots
    npm i puppeteer-core @sparticuz/chromium
    node e2e.mjs <runtime dir> 412 892 1      # <runtime dir> = layout produced by the Dockerfile (server.js + public/)
    node glcount.mjs <runtime dir> tag medium  # draw calls / triangles per frame

`br.mjs` sets LD_LIBRARY_PATH for a machine without system Chromium libraries; remove that line elsewhere.
