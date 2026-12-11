# New asset sources (collected 2026-12-11)

Everything below was added under `client/public/`. No existing file was changed or overwritten.
Stills: WebP, at most 1600 px wide, quality 82 (ImageMagick). Videos: H.264, at most 1280 px wide, CRF 28, preset slow, yuv420p, no audio, `+faststart`.

## IntelX: `research/intelx/`

Source: IntelX project page https://irvlutd.github.io/IntelX/ (repo https://github.com/IRVLUTD/IntelX, MIT). Credit: IntelX authors (Saurav Dosi, Itay Kadosh, Yu Xiang), IRVL UT Dallas.

| File | Shows | Source URL |
|---|---|---|
| `teaser.webp` (1600x723) | Fig. 1 overview/teaser: robot in an unseen 2D map, local window, U-Net coverage-gain prediction, components and junctions, local and global planner | https://irvlutd.github.io/IntelX/static/img/fig1_overview.webp |
| `architecture.webp` (1600x667) | Fig. 2 method: dataset collection, coverage prediction U-Net, local and global planner | https://irvlutd.github.io/IntelX/static/img/fig2_architecture.webp |
| `local-planner.webp` (1600x806) | Fig. 4 local planner: goals at a junction, local-only stall, recovery | https://irvlutd.github.io/IntelX/static/img/fig4_local_planner.webp |
| `final-trajectory.webp` (876x786) | Global-planner walkthrough, final step: the final exploration trajectory | https://irvlutd.github.io/IntelX/static/img/global/s8_final_trajectory.webp |
| `wordmark.svg` | IntelX wordmark. Copied unchanged; checked for scripts and event handlers (none). | https://irvlutd.github.io/IntelX/static/img/intelx-wordmark.svg |
| `in-action.mp4` (1280x720, 15 s, 0.9 MB) | Simulation exploration of KTH Small Office 1, with the predicted coverage-gain field, junctions and path | https://irvlutd.github.io/IntelX/static/video/intelx_in_action.mp4 |
| `in-action-poster.webp` | Poster for the clip above: the official poster, final state at 99.2 % coverage and 120 m | https://irvlutd.github.io/IntelX/static/video/intelx_in_action_poster.jpg |
| `overview-video.mp4` (1280x822, 174 s, 6.5 MB) | Narrated overview video with the audio removed. Subtitles are burned into the frames. | https://irvlutd.github.io/IntelX/static/video/intelx_overview.mp4 |
| `overview-video-poster.webp` | Frame at 4 s: IntelX title card and its subtitle | Extracted from the video above |

## RPX: `research/rpx/` (new files only)

Source: RPX project page https://irvlutd.github.io/RPX/ (linked from `research.ts`). Toolkit/code: MIT. Dataset: CC BY 4.0 (https://huggingface.co/datasets/IRVLUTD/RPX). Credit: RPX authors / IRVLUTD.

| File | Shows | Source URL |
|---|---|---|
| `teaser.webp` (1600x928) | Project hero/teaser: the RPX unified benchmark. Shows the four scene phases (clutter, interaction, clean, ego), the six tasks, single-object and multi-object scenes, and the data modalities. | https://irvlutd.github.io/RPX/assets/images/rpx-hero.webp |
| `metric-pipeline.webp` (1600x861) | Evaluation pipeline: metric tensor, difficulty and phase axes, MANOVA, robustness Φ and worst-phase quality J | https://irvlutd.github.io/RPX/assets/images/metric-pipeline.webp |
| `project-showcase.mp4` (1280x720, 165 s, 13 MB) | Full showcase video from the project page. It is not the same file as the existing `showcase.mp4`, which came from the HF jumbotron clip. | https://irvlutd.github.io/RPX/assets/videos/showcase.mp4 |
| `project-showcase-poster.webp` | Official video poster | https://irvlutd.github.io/RPX/assets/images/video-poster.webp |

## LCA / cellular sheaves: `research/sheaves/`

| File | Shows | Source |
|---|---|---|
| `hero.webp` (1600x1674) | Fig. 1, the layered architecture: (A) sheaf with R^4 stalks on a ring formation and its clique tree, (B) constrained harmonic reference and two-stage filter, (C) per-agent tracking with the constrained and unconstrained formations around obstacles | Rendered at 600 dpi with `pdftocairo` from the vector original `~/Projects/GATAS/sheaves/sheaf-layered-control-rev/figures/hero_architecture_draft.pdf` (revision 20, 2026-12-09), then trimmed and resized |
| `hero.png` (1600x1674, transparent outside the panels) | Same figure as PNG | Same |

Credit: Itay Kadosh, Richard Samuelson, James P. Fairbanks (own work).

## Logos: `logos/`

| File | Shows | Source URL | License / note |
|---|---|---|---|
| `uf.svg` | University of Florida "UF / University of Florida" logo | https://commons.wikimedia.org/wiki/File:University_of_Florida_logo.svg | Public domain on Commons (text logo); trademark of UF |
| `utdallas-emblem.svg` | UT Dallas two-color emblem (round seal-style "UTD, Est. 1969") | https://commons.wikimedia.org/wiki/File:UT_Dallas_2_Color_Emblem_-_SVG_Brand_Identity_File.svg | CC BY-SA 4.0, The University of Texas at Dallas; trademark |
| `utdallas-wordmark.svg` | UT Dallas stacked UTD monogram and "The University of Texas at Dallas" wordmark | https://commons.wikimedia.org/wiki/File:UT_Dallas_Wordmark_-_-_SVG_Brand_Identity_File.svg | CC BY-SA 4.0, The University of Texas at Dallas; trademark |
| `nvidia.svg` | NVIDIA eye mark and wordmark (black text) | https://commons.wikimedia.org/wiki/File:NVIDIA_logo.svg | Listed as Apache 2.0 on Commons; NVIDIA trademark |
| `gatas.png` (400x370, transparent) | GATAS Lab logo (G-A-A-S commutative square with τ) | Trimmed and resized from the repo's existing `client/public/gatas_logo.png`. It is the same file as `~/Projects/GATAS/sheaves/*/figures/GATAS-logo.png`. | Lab's own logo |
| `irvl.png` (400x368, transparent) | IRVL "Intelligent Robotics and Vision Lab, UT Dallas" robot logo | Made from the repo's existing `client/public/irvl_logo.png`, which matches the lab's GitHub avatar https://github.com/IRVLUTD.png. The white background was flood-filled to transparent from the corners, so the robot's eye whites are kept. | Lab's own logo |

Not added: AFOSR. Commons has no clean AFOSR logo, only the parent AFRL emblem (https://commons.wikimedia.org/wiki/File:Air_Force_Research_Laboratory.svg, public domain), and that is a different mark.
