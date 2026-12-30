# Third-party notices

This index covers third-party font software and code included in the CodeSentinel frontend distribution. The linked files preserve the upstream license text and copyright notices. The project’s original source and artwork are under a separate rights review.

## Fonts

All five families are variable WOFF2 distributions under the SIL Open Font License 1.1. The Google Fonts revisions below come from the locked Fontsource package metadata.

| Family | Fontsource package version | Google Fonts revision | Copyright | OFL notice |
| --- | --- | --- | --- | --- |
| Atkinson Hyperlegible Mono | 5.3.0 | v8 | 2020–2024 The Atkinson Hyperlegible Mono Project Authors | [Packaged OFL](third-party-licenses/fonts/atkinson-hyperlegible-mono-OFL.txt) · [Upstream OFL](https://github.com/google/fonts/blob/main/ofl/atkinsonhyperlegiblemono/OFL.txt) |
| Atkinson Hyperlegible Next | 5.3.0 | v7 | 2020–2024 The Atkinson Hyperlegible Next Project Authors | [Packaged OFL](third-party-licenses/fonts/atkinson-hyperlegible-next-OFL.txt) · [Upstream OFL](https://github.com/google/fonts/blob/main/ofl/atkinsonhyperlegiblenext/OFL.txt) |
| Geist | 5.3.0 | v5 | 2024 The Geist Project Authors | [Packaged OFL](third-party-licenses/fonts/geist-OFL.txt) · [Upstream OFL](https://github.com/google/fonts/blob/main/ofl/geist/OFL.txt) |
| Instrument Sans | 5.3.0 | v4 | 2022 The Instrument Sans Project Authors | [Packaged OFL](third-party-licenses/fonts/instrument-sans-OFL.txt) · [Upstream OFL](https://github.com/google/fonts/blob/main/ofl/instrumentsans/OFL.txt) |
| JetBrains Mono | 5.3.0 | v24 | 2020 The JetBrains Mono Project Authors | [Packaged OFL](third-party-licenses/fonts/jetbrains-mono-OFL.txt) · [Upstream OFL](https://github.com/google/fonts/blob/main/ofl/jetbrainsmono/OFL.txt) |

## Vendored components

| Component | License | Original text |
| --- | --- | --- |
| Basis Universal 1.50.0 | Apache-2.0 | [License](third-party-licenses/vendored/basis-universal-1.50.0-APACHE-2.0.txt) · [v1.50.0 source license](https://github.com/BinomialLLC/basis_universal/blob/051ad6d8a64bb95a79e8601c317055fd1782ad3e/LICENSE) |
| Zstandard 1.4.9 in Basis | BSD-3-Clause | [License](third-party-licenses/vendored/basis-zstandard-1.4.9-BSD-3-Clause.txt) · [Bundled Zstandard license](https://github.com/BinomialLLC/basis_universal/blob/051ad6d8a64bb95a79e8601c317055fd1782ad3e/zstd/LICENSE) |
| KTX-Parse 1.1.0 in Three.js | MIT | [License](third-party-licenses/vendored/ktx-parse-1.1.0-MIT.txt) · [Pinned source license](https://github.com/donmccurdy/KTX-Parse/blob/d47bd1767d8ad50a6fccf1a7bfebd493a915fc93/LICENSE) |
| Meshoptimizer 1.1 decoder in Three.js | MIT | [License](third-party-licenses/vendored/meshoptimizer-1.1-MIT.txt) · [v1.1 source license](https://github.com/zeux/meshoptimizer/blob/v1.1/LICENSE.md) |
| Standalone Zstd decoder in Three.js r187 | MIT and BSD-3-Clause | [License](third-party-licenses/vendored/zstddec-three-r187-LICENSE.txt) · [Source license](https://github.com/donmccurdy/zstddec-wasm/blob/v0.0.2/LICENSE) |
| Feather icon portions in Lucide | MIT | [License](third-party-licenses/vendored/feather-MIT.txt) · [Feather license](https://github.com/feathericons/feather/blob/v4.29.0/LICENSE) |

Both Basis files in Three.js 0.187.0 match the original Basis Universal 1.50.0 release. The transcoder source carries the notice “Copyright (C) 2019-2024 Binomial LLC. All Rights Reserved.” That upstream release contains the Apache license and has no standalone NOTICE file. The shipped decoder enables KTX2/Zstandard support. The Zstandard BSD notice accompanies the build.

Three.js also ships a standalone Zstd decoder. Its embedded Wasm matches the payload in `zstddec` releases 0.0.1, 0.0.2 and 0.1.0. Those releases carry identical MIT and BSD text. The vendored wrapper is identified by Three.js release r187.

## Optional Firebase App Check

The connected Firebase workspace can use the Firebase JavaScript SDK 13.4.0 for web attestation. The App and App Check modules and their Firebase runtime helpers use Apache 2.0. [Packaged license](third-party-licenses/npm/firebase-js-sdk-13.4.0-APACHE-2.0.txt) · [Release source](https://github.com/firebase/firebase-js-sdk/tree/firebase%4013.4.0)

## Bundled npm packages

Package versions come from the lockfile and the production bundle module inventory. The Vite entry covers the generated modulepreload helper. Packages installed for authoring, testing or building retain the notices in their own distributions.

| Package | Version | Declared license | Original text |
| --- | --- | --- | --- |
| `@floating-ui/core` | 1.8.0 | MIT | [License](third-party-licenses/npm/floating-ui-core-1.8.0.txt) |
| `@floating-ui/dom` | 1.8.0 | MIT | [License](third-party-licenses/npm/floating-ui-dom-1.8.0.txt) |
| `@floating-ui/react-dom` | 2.1.9 | MIT | [License](third-party-licenses/npm/floating-ui-react-dom-2.1.9.txt) |
| `@floating-ui/utils` | 0.2.12 | MIT | [License](third-party-licenses/npm/floating-ui-utils-0.2.12.txt) |
| `@phosphor-icons/react` | 2.1.10 | MIT | [License](third-party-licenses/npm/phosphor-icons-react-2.1.10.txt) |
| `@radix-ui/primitive` | 1.2.0 | MIT | [License](third-party-licenses/npm/radix-ui-primitive-1.2.0.txt) |
| `@radix-ui/react-collection` | 1.2.0 | MIT | [License](third-party-licenses/npm/radix-ui-react-collection-1.2.0.txt) |
| `@radix-ui/react-compose-refs` | 1.1.5 | MIT | [License](third-party-licenses/npm/radix-ui-react-compose-refs-1.1.5.txt) |
| `@radix-ui/react-context` | 1.3.0 | MIT | [License](third-party-licenses/npm/radix-ui-react-context-1.3.0.txt) |
| `@radix-ui/react-dialog` | 1.3.1 | MIT | [License](third-party-licenses/npm/radix-ui-react-dialog-1.3.1.txt) |
| `@radix-ui/react-direction` | 1.2.0 | MIT | [License](third-party-licenses/npm/radix-ui-react-direction-1.2.0.txt) |
| `@radix-ui/react-dismissable-layer` | 1.2.1 | MIT | [License](third-party-licenses/npm/radix-ui-react-dismissable-layer-1.2.1.txt) |
| `@radix-ui/react-dropdown-menu` | 2.2.1 | MIT | [License](third-party-licenses/npm/radix-ui-react-dropdown-menu-2.2.1.txt) |
| `@radix-ui/react-focus-guards` | 1.2.0 | MIT | [License](third-party-licenses/npm/radix-ui-react-focus-guards-1.2.0.txt) |
| `@radix-ui/react-focus-scope` | 1.3.1 | MIT | [License](third-party-licenses/npm/radix-ui-react-focus-scope-1.3.1.txt) |
| `@radix-ui/react-id` | 1.1.4 | MIT | [License](third-party-licenses/npm/radix-ui-react-id-1.1.4.txt) |
| `@radix-ui/react-menu` | 2.2.1 | MIT | [License](third-party-licenses/npm/radix-ui-react-menu-2.2.1.txt) |
| `@radix-ui/react-popper` | 1.4.0 | MIT | [License](third-party-licenses/npm/radix-ui-react-popper-1.4.0.txt) |
| `@radix-ui/react-portal` | 1.2.0 | MIT | [License](third-party-licenses/npm/radix-ui-react-portal-1.2.0.txt) |
| `@radix-ui/react-presence` | 1.1.11 | MIT | [License](third-party-licenses/npm/radix-ui-react-presence-1.1.11.txt) |
| `@radix-ui/react-primitive` | 2.2.0 | MIT | [License](third-party-licenses/npm/radix-ui-react-primitive-2.2.0.txt) |
| `@radix-ui/react-roving-focus` | 1.2.1 | MIT | [License](third-party-licenses/npm/radix-ui-react-roving-focus-1.2.1.txt) |
| `@radix-ui/react-slot` | 1.5.0 | MIT | [License](third-party-licenses/npm/radix-ui-react-slot-1.5.0.txt) |
| `@radix-ui/react-use-callback-ref` | 1.1.5 | MIT | [License](third-party-licenses/npm/radix-ui-react-use-callback-ref-1.1.5.txt) |
| `@radix-ui/react-use-controllable-state` | 1.3.0 | MIT | [License](third-party-licenses/npm/radix-ui-react-use-controllable-state-1.3.0.txt) |
| `@radix-ui/react-use-effect-event` | 0.0.5 | MIT | [License](third-party-licenses/npm/radix-ui-react-use-effect-event-0.0.5.txt) |
| `@radix-ui/react-use-is-hydrated` | 0.1.3 | MIT | [License](third-party-licenses/npm/radix-ui-react-use-is-hydrated-0.1.3.txt) |
| `@radix-ui/react-use-layout-effect` | 1.1.4 | MIT | [License](third-party-licenses/npm/radix-ui-react-use-layout-effect-1.1.4.txt) |
| `@radix-ui/react-use-size` | 1.1.5 | MIT | [License](third-party-licenses/npm/radix-ui-react-use-size-1.1.5.txt) |
| `aria-hidden` | 1.2.6 | MIT | [License](third-party-licenses/npm/aria-hidden-1.2.6.txt) |
| `framer-motion` | 14.9.0 | MIT | [License](third-party-licenses/npm/framer-motion-14.9.0.txt) |
| `get-nonce` | 1.0.1 | MIT | [License](third-party-licenses/npm/get-nonce-1.0.1.txt) |
| `libphonenumber-js` | 1.13.17 | MIT | [License](third-party-licenses/npm/libphonenumber-js-1.13.17.txt) · [Upstream numbering metadata attribution and Apache license](third-party-licenses/vendored/google-libphonenumber-metadata-APACHE-2.0.txt) |
| `lucide-react` | 1.96.0 | ISC and Feather MIT | [License](third-party-licenses/npm/lucide-react-1.96.0.txt) |
| Vendored GitHub outline from `lucide-react` | 0.469.0 | ISC and Feather MIT | [Legacy license](third-party-licenses/npm/lucide-react-0.469.0.txt) · [Feather license](third-party-licenses/vendored/feather-MIT.txt) |
| `motion` | 14.9.0 | MIT | [License](third-party-licenses/npm/motion-14.9.0.txt) |
| `motion-dom` | 14.9.0 | MIT | [License](third-party-licenses/npm/motion-dom-14.9.0.txt) |
| `motion-utils` | 14.7.0 | MIT | [License](third-party-licenses/npm/motion-utils-14.7.0.txt) |
| `react` | 19.3.1 | MIT | [License](third-party-licenses/npm/react-19.3.1.txt) |
| `react-dom` | 19.3.1 | MIT | [License](third-party-licenses/npm/react-dom-19.3.1.txt) |
| `react-remove-scroll` | 2.7.2 | MIT | [License](third-party-licenses/npm/react-remove-scroll-2.7.2.txt) |
| `react-remove-scroll-bar` | 2.3.8 | MIT | [License](third-party-licenses/npm/react-remove-scroll-bar-2.3.8.txt) |
| `react-router` | 7.18.5 | MIT | [License](third-party-licenses/npm/react-router-7.18.5.txt) |
| `react-style-singleton` | 2.2.3 | MIT | [License](third-party-licenses/npm/react-style-singleton-2.2.3.txt) |
| `scheduler` | 0.28.0 | MIT | [License](third-party-licenses/npm/scheduler-0.28.0.txt) |
| `three` | 0.187.0 | MIT | [License](third-party-licenses/npm/three-0.187.0.txt) |
| `tslib` | 2.9.1 | 0BSD | [License](third-party-licenses/npm/tslib-2.9.1.txt) |
| `use-callback-ref` | 1.3.3 | MIT | [License](third-party-licenses/npm/use-callback-ref-1.3.3.txt) |
| `use-sidecar` | 1.1.3 | MIT | [License](third-party-licenses/npm/use-sidecar-1.1.3.txt) |
| `vite` (modulepreload helper) | 8.3.5 | MIT | [License](third-party-licenses/npm/vite-8.3.5.txt) |

The `react-remove-scroll-bar` 2.3.8 package declares MIT and ships without a license file. The linked text is the [upstream project’s MIT notice](https://github.com/theKashey/react-remove-scroll-bar/blob/8ca9ba5ea52de03308fe8ced94f7b159a44d28ff/LICENSE). The package’s registry-reported source revision could not be retrieved from the public upstream repository.
