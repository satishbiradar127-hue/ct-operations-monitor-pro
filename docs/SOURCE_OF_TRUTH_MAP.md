# SOURCE OF TRUTH DIRECTORY MAP
**Project:** CT Operations Monitor Pro  
**Canonical Workspace:** `C:\Users\Orange Carrot\Downloads\CT_Operations_Monitor_Pro_v11.1.53_BALANCED_FINAL`

---

## 1. Production Source Directories

### EAST-3 Production Source (Active Development Target)
- **Path:** `CT_OPERATIONS_DUAL_DIALER_RELEASE\CT_Operations_Monitor_East3\src\`
- **Files:**
  - `manifest.json`: Extension Manifest V3 (`https://east-3.calltools.io/*`)
  - `content.js`: Non-invasive background scrape orchestration
  - `parser.js`: DOM extraction and table parsers
  - `intelligence.js`: CT Data Intelligence Engine & Daily Reporting Store
  - `dashboard.js`: Real-time Command Center UI logic
  - `dashboard.css`: Scoped dark-theme styles
  - `helpers.js`: Formatting, Wilson LCB, and reporting generators
  - `ng_bridge.js`: Native Angular DOM attribute injector

### EAST-2 Production Source (Strictly Frozen & Preserved)
- **Path:** `CT_OPERATIONS_DUAL_DIALER_RELEASE\CT_Operations_Monitor_East2\src\`
- **Status:** Frozen at v11.3.9 (`SHA-256 f35bd1446e4beb26aa901cb102505a7bdd6a356f28a3af22d3f24c908286eccc`).

---

## 2. Test Suites
- **EAST-3 Suite:** `CT_OPERATIONS_DUAL_DIALER_RELEASE\CT_Operations_Monitor_East3\tests\suite.test.js` (369 tests)
- **EAST-2 Suite:** `CT_OPERATIONS_DUAL_DIALER_RELEASE\CT_Operations_Monitor_East2\tests\suite.test.js` (345 tests)
- **Root Suite:** `tests\suite.test.js` (47 tests)

---

## 3. Distribution & Release Packages
- **Active Release Directory:** `releases\v11.4.0\`
  - `CT_Operations_Monitor_East3_v11.4.0.zip` (SHA-256: `7ec694bb8b098043e4f5d54c44fb04cfbed8a1ab9fd818221a56a2d3e61f7229`)
  - `CT_Operations_Monitor_East2_v11.3.9.zip` (SHA-256: `f35bd1446e4beb26aa901cb102505a7bdd6a356f28a3af22d3f24c908286eccc`)
  - `SHA256SUMS.txt`
- **Legacy / Historical Release:** `releases\v11.3.9\`
- **Release Packages Mirror:** `CT_OPERATIONS_DUAL_DIALER_RELEASE\RELEASE_PACKAGES\`

