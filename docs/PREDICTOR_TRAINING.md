# Predictor training report

Written by `scripts/train-predictor.mjs`. Every figure below was measured by the engine on the files listed; rerun the script to reproduce it.

- Tuning files: 12 (silesia-files), 211.9 MB
- Test files: 74 (everyday), 64.3 MB
- Regions of 256 KB measured: 1108

## Which method wins, predicted before running anything

Grouped 6-fold cross-validation over all 86 files: every prediction below was made by a tree that had not seen that file.

| Rule | Regions right | Bytes lost vs best | Whole files right |
|---|---|---|---|
| Trained tree | 1102 of 1108 (99.5%) | +0.00% | 82 of 86 (95.3%) |
| Old hand-written rule | 1074 of 1108 (96.9%) | +0.30% | 74 of 86 (86.0%) |
| Always LZ77 + Huffman | 1102 of 1108 (99.5%) | +0.00% | 82 of 86 (95.3%) |

## Where to cut: the smart codec's settings

Two settings: the estimated saving (in bytes) a window must offer before a new part starts, and the smallest part that may be cut off. They were chosen using the tuning files only, then checked on the test files.

Sizes are totals relative to the best single method on each whole file (70672221 bytes for tuning, 18748412 for test): below 100% means smart is smaller. "Worse" counts files that came out more than 1% larger than their best single method.

| Saving needed | Smallest part | Parts (tuning) | Tuning size | Worse (tuning) | Parts (test) | Test size | Worse (test) |
|---|---|---|---|---|---|---|---|
| 512 | 0 KB | 1351 | 98.8% | 0 | 409 | 99.4% | 5 |
| 512 | 32 KB | 1010 | 98.7% | 0 | 341 | 99.5% | 4 |
| 512 | 64 KB | 707 | 98.7% | 0 | 262 | 99.5% | 4 |
| 512 | 128 KB | 471 | 98.7% | 0 | 200 | 99.4% | 3 |
| 1024 **chosen** | 0 KB | 725 | 98.5% | 0 | 259 | 99.1% | 3 |
| 1024 | 32 KB | 634 | 98.5% | 0 | 236 | 99.2% | 3 |
| 1024 | 64 KB | 483 | 98.5% | 0 | 193 | 99.1% | 2 |
| 1024 | 128 KB | 340 | 98.6% | 0 | 158 | 99.2% | 2 |
| 2048 | 0 KB | 346 | 98.5% | 0 | 150 | 99.1% | 2 |
| 2048 | 32 KB | 338 | 98.5% | 0 | 146 | 99.1% | 2 |
| 2048 | 64 KB | 300 | 98.5% | 0 | 142 | 99.1% | 2 |
| 2048 | 128 KB | 219 | 98.5% | 0 | 133 | 99.2% | 2 |
| 4096 | 0 KB | 102 | 98.9% | 0 | 109 | 99.4% | 2 |
| 4096 | 32 KB | 102 | 98.9% | 0 | 109 | 99.4% | 2 |
| 4096 | 64 KB | 95 | 98.9% | 0 | 109 | 99.4% | 2 |
| 4096 | 128 KB | 87 | 98.9% | 0 | 101 | 99.5% | 2 |

## The final tree

Trained on all 86 files. This is what the engine runs.

```
-> LZ77 + Huffman
```

## Files

- tune: dickens (10192446 bytes)
- tune: mozilla (51220480 bytes)
- tune: mr (9970564 bytes)
- tune: nci (33553445 bytes)
- tune: ooffice (6152192 bytes)
- tune: osdb (10085684 bytes)
- tune: reymont (6627202 bytes)
- tune: samba (21606400 bytes)
- tune: sao (7251944 bytes)
- tune: webster (41458703 bytes)
- tune: x-ray (8474240 bytes)
- tune: xml (5345280 bytes)
- test: csv-1-zip_sums.csv (342934 bytes)
- test: csv-2-umath-validation-set-arccosh.csv (61365 bytes)
- test: csv-3-umath-validation-set-arctan.csv (60305 bytes)
- test: csv-4-umath-validation-set-cos.csv (59122 bytes)
- test: csv-5-umath-validation-set-expm1.csv (60299 bytes)
- test: csv-6-umath-validation-set-log2.csv (68917 bytes)
- test: gz-1-BIG5-HKSCS.gz (110198 bytes)
- test: gz-2-sign.input.gz (50330 bytes)
- test: gz-3-GBK2K-H.json.gz (109017 bytes)
- test: gz-4-KSCms-UHC-H.json.gz (66816 bytes)
- test: gz-5-UniGB-UTF8-H.json.gz (111451 bytes)
- test: gz-6-UniKS-UCS2-H.json.gz (68344 bytes)
- test: gz-7-changelog.Debian.gz (84345 bytes)
- test: gz-8-EUC-KR.gz (58543 bytes)
- test: jpg-1-pyparsingClassDiagram_1.5.2.jpg (236402 bytes)
- test: jpg-2-pyparsingClassDiagram_3.0.9.jpg (287969 bytes)
- test: js-1-browser-source-map-support.js (53583 bytes)
- test: js-2-jszip.min.js (97630 bytes)
- test: js-3-graphql.js (45705 bytes)
- test: js-4-definitions.js (91720 bytes)
- test: js-5-webStandardStreamableHttp.js (46208 bytes)
- test: js-6-compile.js (92003 bytes)
- test: js-7-index.cjs.js (121743 bytes)
- test: js-8-pako.es5.js (241626 bytes)
- test: json-1-bq.json (41967 bytes)
- test: json-2-service-2.json (48785 bytes)
- test: json-3-service-2.json (238101 bytes)
- test: json-4-service-2.json (155214 bytes)
- test: json-5-service-2.json (110559 bytes)
- test: json-6-service-2.json (217116 bytes)
- test: json-7-service-2.json (812261 bytes)
- test: json-8-diagnosticMessages.generated.json (345510 bytes)
- test: png-1-requests-sidebar.png (306086 bytes)
- test: png-2-ss-compressed.png (372015 bytes)
- test: png-3-basic.png (46426 bytes)
- test: png-4-logo.png (82798 bytes)
- test: png-5-intro.png (83409 bytes)
- test: png-6-euro_2.png (52255 bytes)
- test: png-7-benchRGB-interlace.png (47483 bytes)
- test: py-1-printers.py (111870 bytes)
- test: py-2-compute_alpha_messages.py (6171476 bytes)
- test: py-3-observability_v1_messages.py (49585 bytes)
- test: py-4-descriptor.py (53500 bytes)
- test: py-5-connectionpool.py (43371 bytes)
- test: py-6-_client.py (65714 bytes)
- test: py-7-compat.py (41487 bytes)
- test: py-8-base.py (101659 bytes)
- test: so-1-libaws-crt-cpp.so (1012968 bytes)
- test: so-2-psych.so (180808 bytes)
- test: so-3-iso_8859_13.so (104640 bytes)
- test: so-4-windows_1254.so (75600 bytes)
- test: so-5-sha1.so (106184 bytes)
- test: so-6-libcuilo.so (4708216 bytes)
- test: so-7-utf8_and_gbk.so (157776 bytes)
- test: so-8-libsmime3.so (162208 bytes)
- test: sqlite-1-db.sqlite (73728 bytes)
- test: svg-1-requests-logo.svg (883794 bytes)
- test: svg-2-weather-clouds-night.svg (66966 bytes)
- test: svg-3-libreoffice-oasis-spreadsheet.svg (47859 bytes)
- test: svg-4-user-trash-full.svg (58297 bytes)
- test: tar-_usr_lib_python3.11_pydoc_data.tar (1269760 bytes)
- test: tar-e_claude_daa-cp_node_modules_jspdf_dist.tar (30156800 bytes)
- test: ttf-1-codicon-DCmgc-ay.ttf (80340 bytes)
- test: ttf-2-Lato-Regular.ttf (96184 bytes)
- test: ttf-3-Lato-LightItalic.ttf (94196 bytes)
- test: ttf-4-Carlito-Italic.ttf (615236 bytes)
- test: ttf-5-FreeSansOblique.ttf (885180 bytes)
- test: ttf-6-JetBrainsMono-SemiBold.ttf (269932 bytes)
- test: wasm-1-webp_codec.wasm (565369 bytes)
- test: wasm-2-resvg.wasm (2478606 bytes)
- test: wasm-3-tree-sitter-bash.wasm (1380769 bytes)
- test: zip-1-v1.0.0.zip (650281 bytes)
- test: zip-3-images_colibre.zip (2905184 bytes)
- test: zip-4-images_colibre_dark_svg.zip (3004944 bytes)
