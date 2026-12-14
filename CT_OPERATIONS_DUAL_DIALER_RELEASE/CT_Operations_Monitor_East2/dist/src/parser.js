console.log("CT Operations Monitor parser loaded (" + ("EAST-2") + ") — v11.5.0"); // compat v11.3.8

var CT_ACTIVE_IMAGE_STATE_CACHE = typeof CT_ACTIVE_IMAGE_STATE_CACHE !== "undefined" ? CT_ACTIVE_IMAGE_STATE_CACHE : new Map();

var CT_EAST2_BUILD_ID = "east2-11.5.0-20261207-final";

window.CTParser = {

    BUILD_ID: "east2-11.5.0-20261207-final",
    CT_EAST2_BUILD_ID: "east2-11.5.0-20261207-final",
    TARGET_HOST: "east-2.calltools.io",
    DIALER: "EAST-2",

    isAllowedHost() {
        try {
            if (typeof window === "undefined" || !window.location || !window.location.hostname) return true;
            const host = String(window.location.hostname).toLowerCase();
            if (!host) return true;
            if (host.endsWith(".calltools.io") && host !== this.TARGET_HOST) return false;
            return true;
        } catch (e) { return true; }
    },

    get(cls, row) {
        const cell = row.querySelector("." + cls);
        if (!cell) return "";

        const select = cell.querySelector("select");
        if (select) return String(select.value || "").trim();

        return String(cell.textContent || cell.innerText || "")
            .replace(/\s+/g, " ")
            .trim();
    },

    campaignLeafHeaders(table) {
        if (!table) return [];
        if (table._cachedCampaignLeafHeaders && table._cachedCampaignLeafHeaders.length > 0) {
            return table._cachedCampaignLeafHeaders;
        }
        const rows = Array.from(table.querySelectorAll('thead tr, tr.mat-header-row, tr.mat-mdc-header-row, tr[role="row"]'));
        const headerRows = rows.filter(function (row) {
            return Array.from(row.querySelectorAll('th, [role="columnheader"]')).length > 0;
        });
        if (!headerRows.length) return [];
        const leafRow = headerRows.slice().sort(function (a, b) {
            return b.querySelectorAll('th, [role="columnheader"]').length - a.querySelectorAll('th, [role="columnheader"]').length;
        })[0];
        const res = Array.from(leafRow.querySelectorAll('th, [role="columnheader"]'));
        table._cachedCampaignLeafHeaders = res;
        return res;
    },

    findHeaderCell(row, labels, occurrence) {
        const table = row.closest('table, mat-table');
        if (!table) return null;
        const wanted = (labels || []).map(function (v) { return String(v).replace(/\s+/g, ' ').trim().toLowerCase(); });
        const headers = this.campaignLeafHeaders(table);
        const matches = headers.filter(function (h) {
            const text = String(h.innerText || h.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
            return wanted.includes(text);
        });
        const header = matches[Math.max(0, Number(occurrence || 0))];
        if (!header) return null;

        // Prefer the shared Material/CDK column class when it exists between header and row.
        const headerClasses = typeof header.className === 'string' ? header.className.split(/\s+/).filter(Boolean) : [];
        for (const cls of headerClasses) {
            if (!/^(mat|cdk)-column-/.test(cls)) continue;
            const cell = row.querySelector('.' + cls);
            if (cell) return cell;
        }

        const headerRect = header.getBoundingClientRect ? header.getBoundingClientRect() : null;
        const cells = Array.from(row.querySelectorAll('td.mat-cell, td.mat-mdc-cell, td, [role="cell"]'));
        if (headerRect && headerRect.width) {
            const center = headerRect.left + headerRect.width / 2;
            const byGeometry = cells.find(function (cell) {
                const r = cell.getBoundingClientRect ? cell.getBoundingClientRect() : null;
                return r && r.width && center >= r.left - 2 && center <= r.right + 2;
            });
            if (byGeometry) return byGeometry;
        }
        const headerIndex = headers.indexOf(header);
        if (headerIndex >= 0 && cells[headerIndex]) return cells[headerIndex];
        const nonSelection = cells.filter(function (c) {
            const signal = String(c.className || '').toLowerCase();
            return !/mat-column-select|cdk-column-select|checkbox/.test(signal);
        });
        return nonSelection[headerIndex] || null;
    },

    getByHeader(row, labels, fallbackClasses, occurrence) {
        for (const cls of (fallbackClasses || [])) {
            const cell = row.querySelector('.' + cls);
            if (cell) return String(cell.textContent || cell.innerText || '').replace(/\s+/g, ' ').trim();
        }
        const cell = this.findHeaderCell(row, labels, occurrence);
        if (!cell) return '';
        const select = cell.querySelector && cell.querySelector('select');
        if (select) return String(select.value || '').trim();
        return String(cell.textContent || cell.innerText || '').replace(/\s+/g, ' ').trim();
    },

    readActiveState(row) {
        // CallTools' Active column is the source of truth. The UI has changed
        // its rendered control several times, so do not depend on one generated
        // Angular class. Resolve the Active cell first, then inspect the actual
        // control/icon state inside that cell.
        const cellSelectors = [
            '.cdk-column-campaign__active',
            '.cdk-column-active',
            '[class*="cdk-column-campaign__active"]',
            '[class*="cdk-column-active"]',
            '[data-column="active"]',
            '[data-column-name="active"]'
        ];

        let cell = null;

        // Prefer the visible table column position over generated Angular class
        // names. In the current CallTools UI the header is explicitly "Active"
        // and this guarantees we inspect the same cell the operator sees.
        const table = row.closest('table, mat-table');
        if (table) {
            let activeClass = table._cachedActiveClass;
            if (activeClass === undefined) {
                const headers = Array.from(table.querySelectorAll(
                    'thead th, tr.mat-header-row th, tr.mat-mdc-header-row th, th, [role="columnheader"]'
                ));
                const activeHeader = headers.find(function (header) {
                    const text = String(header.textContent || header.innerText || '')
                        .replace(/\s+/g, ' ').trim().toLowerCase();
                    return text === 'active' || text === 'status';
                });
                if (activeHeader) {
                    const headerClasses = typeof activeHeader.className === 'string'
                        ? activeHeader.className.split(/\s+/).filter(Boolean)
                        : [];
                    activeClass = headerClasses.find(cls => /^((cdk|mat)-column-)/.test(cls)) || null;
                } else {
                    activeClass = null;
                }
                table._cachedActiveClass = activeClass;
            }
            if (activeClass) {
                cell = row.querySelector('.' + activeClass) || row.querySelector('[class*="' + activeClass + '"]');
            }
        }

        // Geometry fallback: align the Active header with the row cell the
        // operator actually sees. This survives Angular class/name changes and
        // the leading selection checkbox column.
        if (!cell) {
            cell = this.findHeaderCell(row, ['active', 'status']);
        }

        // First try the explicit column selectors. These are safer than a raw
        // positional index because the CallTools row contains a leading
        // selection checkbox column.
        if (!cell) {
            for (const selector of cellSelectors) {
                const candidate = row.querySelector(selector);
                if (candidate) {
                    cell = candidate;
                    break;
                }
            }
        }

        // If no column class is exposed, identify the Active cell by the
        // actual state control rendered inside it. This is the important
        // fallback for the current CallTools Angular build: the green check /
        // gray X is the only row-level state indicator that means Active.
        if (!cell) {
            const candidates = Array.from(row.querySelectorAll(
                'td.mat-cell, td.mat-mdc-cell, td, [role="cell"]'
            ));
            const stateCell = candidates.find(function (candidate) {
                const descendants = [candidate].concat(Array.from(candidate.querySelectorAll('*')));
                const signal = descendants.map(function (node) {
                    return [
                        typeof node.className === 'string' ? node.className : '',
                        node.getAttribute && node.getAttribute('aria-label'),
                        node.getAttribute && node.getAttribute('title'),
                        node.getAttribute && node.getAttribute('data-icon'),
                        node.getAttribute && node.getAttribute('data-icon-name'),
                        node.getAttribute && node.getAttribute('data-material-icon'),
                        node.getAttribute && node.getAttribute('fonticon'),
                        node.textContent || ''
                    ].filter(Boolean).join(' ');
                }).join(' ').toLowerCase();
                return /check_circle|check_circle_outline|highlight_off|radio_button_checked|radio_button_unchecked|toggle_on|toggle_off|mat-checkbox-checked|mat-checkbox-unchecked|mdc-checkbox--selected|mdc-checkbox--unselected/.test(signal);
            });
            if (stateCell) cell = stateCell;
        }

        // Last positional fallback only. This must happen AFTER semantic/icon
        // detection; otherwise the leading selection column can shift the
        // Active header index and make us inspect the Name/Count cell instead.
        if (!cell && table) {
            const headers = Array.from(table.querySelectorAll(
                'thead th, tr.mat-header-row th, tr.mat-mdc-header-row th, th, [role="columnheader"]'
            ));
            const activeHeader = headers.find(function (header) {
                const text = String(header.innerText || header.textContent || '')
                    .replace(/\s+/g, ' ').trim().toLowerCase();
                return text === 'active' || text === 'status';
            });
            if (activeHeader) {
                const cells = Array.from(row.querySelectorAll(
                    'td.mat-cell, td.mat-mdc-cell, td, [role="cell"]'
                ));
                const headerIndex = headers.indexOf(activeHeader);
                const selectionHeaderCount = headers.slice(0, Math.max(0, headerIndex))
                    .filter(function (header) {
                        const signal = [
                            header.getAttribute && header.getAttribute('class'),
                            header.getAttribute && header.getAttribute('data-column'),
                            header.getAttribute && header.getAttribute('aria-label')
                        ].filter(Boolean).join(' ').toLowerCase();
                        const text = String(header.innerText || header.textContent || '')
                            .replace(/\s+/g, ' ').trim().toLowerCase();
                        return /select|checkbox|row-select|mat-column-select|cdk-column-select/.test(signal) || text === '';
                    }).length;
                const dataIndex = Math.max(0, headerIndex - selectionHeaderCount);
                cell = cells[dataIndex] || null;
            }
        }

        // If the generated column/header structure is unavailable, identify a
        // dedicated status cell by its own class/data attributes.
        if (!cell) {
            const candidates = Array.from(row.querySelectorAll(
                'td, [role="cell"], .mat-cell, .mat-mdc-cell'
            ));
            cell = candidates.find(function (candidate) {
                const signal = [
                    candidate.className,
                    candidate.getAttribute && candidate.getAttribute('data-column'),
                    candidate.getAttribute && candidate.getAttribute('data-column-name'),
                    candidate.getAttribute && candidate.getAttribute('aria-label'),
                    candidate.getAttribute && candidate.getAttribute('title')
                ].filter(Boolean).join(' ').toLowerCase();
                return /(^|[\s_-])(active|status)([\s_-]|$)/.test(signal);
            }) || null;
        }

        if (!cell) return null;

        const nodes = [cell].concat(Array.from(cell.querySelectorAll('*')));
        const readBool = function (value) {
            const text = String(value == null ? '' : value).trim().toLowerCase();
            if (['true', '1', 'yes', 'on', 'checked', 'active', 'enabled', 'selected'].includes(text)) return true;
            if (['false', '0', 'no', 'off', 'unchecked', 'inactive', 'disabled', 'unselected'].includes(text)) return false;
            return null;
        };

        // Native checkbox/switch state.
        const input = cell.querySelector('input[type="checkbox"], input[role="switch"]');
        if (input) return Boolean(input.checked);

        // Accessibility/data state.
        for (const node of nodes) {
            const attrs = [
                node.getAttribute && node.getAttribute('aria-checked'),
                node.getAttribute && node.getAttribute('aria-pressed'),
                node.getAttribute && node.getAttribute('data-checked'),
                node.getAttribute && node.getAttribute('data-active'),
                node.getAttribute && node.getAttribute('data-state'),
                node.getAttribute && node.getAttribute('data-status')
            ];
            for (const value of attrs) {
                const parsed = readBool(value);
                if (parsed !== null) return parsed;
            }
        }

        // Material/Angular control classes and icon names.
        const classSignals = nodes.map(function (node) {
            return typeof node.className === 'string' ? node.className.toLowerCase() : '';
        }).join(' ');
        if (/mat-checkbox-checked|mdc-checkbox--selected|mat-slide-toggle-checked|toggle_on|radio_button_checked|check_circle|check_circle_outline/.test(classSignals)) return true;
        if (/mat-checkbox-unchecked|mdc-checkbox--unselected|mat-slide-toggle-unchecked|toggle_off|radio_button_unchecked|highlight_off/.test(classSignals)) return false;

        const signalText = nodes.map(function (node) {
            return [
                node.getAttribute && node.getAttribute('aria-label'),
                node.getAttribute && node.getAttribute('title'),
                node.getAttribute && node.getAttribute('data-testid'),
                node.getAttribute && node.getAttribute('data-icon'),
                node.getAttribute && node.getAttribute('fonticon'),
                node.getAttribute && node.getAttribute('mattooltip'),
                node.getAttribute && node.getAttribute('data-icon-name'),
                node.getAttribute && node.getAttribute('data-material-icon'),
                node.textContent,
                typeof node.className === 'string' ? node.className : ''
            ].filter(Boolean).join(' ').toLowerCase();
        }).join(' | ');

        if (/highlight_off|radio_button_unchecked|toggle_off|\b(inactive|disabled|false|off|unchecked|unselected|close|cancel)\b/.test(signalText)) return false;
        if (/check_circle|check_circle_outline|\bcheck\b|done_all|done_outline|radio_button_checked|toggle_on|\bchecked\b|\bdone\b|\benabled\b|\bselected\b/.test(signalText)) return true;

        // The current CallTools build renders the Active indicator as an <img>
        // inside the Active TD. The screenshot/DOM diagnostic shows the TD has
        // the correct cdk-column-campaign__active class but the cell text is
        // empty, so class/text-only icon detection cannot resolve the state.
        // Read image attributes first, then (when same-origin and already
        // decoded) sample the rendered pixels. This keeps Active sourced from
        // the actual visible Active indicator instead of another campaign metric.
        const imageNodes = cell.querySelectorAll ? Array.from(cell.querySelectorAll('img')) : [];
        for (const image of imageNodes) {
            const imageSignal = [
                image.getAttribute && image.getAttribute('src'),
                image.getAttribute && image.getAttribute('alt'),
                image.getAttribute && image.getAttribute('title'),
                image.getAttribute && image.getAttribute('aria-label'),
                image.getAttribute && image.getAttribute('data-icon'),
                image.getAttribute && image.getAttribute('data-icon-name'),
                image.getAttribute && image.getAttribute('data-material-icon'),
                typeof image.className === 'string' ? image.className : ''
            ].filter(Boolean).join(' ').toLowerCase();

            if (/\b(active|enabled|checked|selected|on|success|green|check|tick)\b/.test(imageSignal)) return true;
            if (/\b(inactive|disabled|unchecked|unselected|off|close|cancel|gray|grey|disabled|error)\b/.test(imageSignal)) return false;

            const imageSrc = String(image.currentSrc || image.src || '').trim();
            if (imageSrc && image.complete && image.naturalWidth > 0) {
                const cached = CT_ACTIVE_IMAGE_STATE_CACHE.get(imageSrc);
                if (cached === true || cached === false) return cached;
                try {
                    const canvas = document.createElement('canvas');
                    const size = 32;
                    canvas.width = size;
                    canvas.height = size;
                    const ctx = canvas.getContext('2d', { willReadFrequently: true });
                    if (ctx) {
                        ctx.clearRect(0, 0, size, size);
                        ctx.drawImage(image, 0, 0, size, size);
                        const pixels = ctx.getImageData(0, 0, size, size).data;
                        let samples = 0;
                        let green = 0;
                        let neutral = 0;
                        let colored = 0;
                        for (let i = 0; i < pixels.length; i += 16) {
                            const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2], a = pixels[i + 3];
                            if (a < 60) continue;
                            samples++;
                            const max = Math.max(r, g, b);
                            const min = Math.min(r, g, b);
                            const saturation = max ? (max - min) / max : 0;
                            if (g >= 90 && g > r * 1.12 && g > b * 1.03) green++;
                            if (saturation < 0.16 && max > 35 && max < 245) neutral++;
                            if (saturation >= 0.16) colored++;
                        }
                        if (samples >= 3) {
                            if (green / samples >= 0.08) {
                                CT_ACTIVE_IMAGE_STATE_CACHE.set(imageSrc, true);
                                return true;
                            }
                            if (neutral / samples >= 0.45 && colored / samples < 0.45) {
                                CT_ACTIVE_IMAGE_STATE_CACHE.set(imageSrc, false);
                                return false;
                            }
                        }
                    }
                } catch (error) { }
            }
        }

        // SVG/icon state. The visible CallTools control is a colored icon; its
        // state can live in fill/stroke rather than color/backgroundColor.
        try {
            for (const node of nodes) {
                const style = window.getComputedStyle(node);
                const values = [
                    style.color, style.backgroundColor, style.borderColor,
                    style.fill, style.stroke
                ].filter(Boolean).join(' ');
                const attrs = [
                    node.getAttribute && node.getAttribute('fill'),
                    node.getAttribute && node.getAttribute('stroke'),
                    node.getAttribute && node.getAttribute('style')
                ].filter(Boolean).join(' ');
                const colors = (values + ' ' + attrs).toLowerCase();

                // Common green active-state rendering, including rgb/rgba and
                // hex forms. This is only evaluated inside the resolved Active cell.
                const rgbMatches = colors.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/g) || [];
                for (const rgb of rgbMatches) {
                    const m = rgb.match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
                    if (!m) continue;
                    const r = Number(m[1]), g = Number(m[2]), b = Number(m[3]);
                    if (g >= 105 && g > r * 1.15 && g > b * 1.03) return true;
                    if (r >= 130 && r > g * 1.15 && r > b * 1.15) return false;
                }

                const hexMatches = colors.match(/#[0-9a-f]{6}/g) || [];
                for (const hex of hexMatches) {
                    const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
                    if (g >= 105 && g > r * 1.15 && g > b * 1.03) return true;
                    if (r >= 130 && r > g * 1.15 && r > b * 1.15) return false;
                }
            }
        } catch (error) { }

        // Final explicit text fallback.
        const text = String(cell.innerText || cell.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
        if (['✓', '✔', 'check', 'check_circle', 'done', 'on', 'active', 'enabled', 'selected'].includes(text)) return true;
        if (['×', '✕', '✖', 'close', 'cancel', 'off', 'inactive', 'disabled', 'unchecked'].includes(text)) return false;

        return null;
    },

    findQueueTable() {
        const isAttached = typeof document !== "undefined" && (
            (document.body && typeof document.body.contains === "function")
                ? document.body.contains(this._cachedQueueTable)
                : (typeof document.contains === "function" ? document.contains(this._cachedQueueTable) : false)
        );
        if (this._cachedQueueTable && isAttached) {
            const hasRows = this._cachedQueueTable.querySelector("tr.mat-row, tr.mat-mdc-row, mat-row, tr[mat-row], [role='row'].mat-row, [role='row'].mat-mdc-row");
            if (hasRows) return this._cachedQueueTable;
        }
        const rawTables = Array.from(document.querySelectorAll("table, mat-table, [role='table']"));
        const tables = rawTables.filter(t => !t.closest || !t.closest("#ct-operations-dashboard, [id^='ct-operations-dashboard'], .ct-dashboard, #ct-operations-root"));
        if (!tables.length) {
            this._cachedQueueTable = null;
            return null;
        }
        // Primary signature: CallTools Queues multi-tier table
        const primary = tables.find(function (table) {
            const text = String(table.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
            const hasCalls = /calls \(today\)|calls today/.test(text);
            const hasAgents = /agents \(now\)|agents now/.test(text);
            const hasWaitOrCallsNow = /wait time|calls \(now\)|calls now|on queue calls/.test(text);
            return (hasCalls && hasAgents) || (hasAgents && hasWaitOrCallsNow);
        });
        if (primary) {
            this._cachedQueueTable = primary;
            return primary;
        }

        // Fallback: table with characteristic queue columns
        const fallback = tables.find(function (table) {
            const text = String(table.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
            return /logged in/.test(text) && /on queue calls/.test(text) && /waiting/.test(text);
        }) || null;
        this._cachedQueueTable = fallback;
        return fallback;
    },

    queueLeafHeaders(table) {
        if (!table) return [];
        if (table._cachedQueueLeafHeaders && table._cachedQueueLeafHeaders.length > 0) {
            return table._cachedQueueLeafHeaders;
        }
        const rows = Array.from(table.querySelectorAll('thead tr, tr.mat-header-row, tr.mat-mdc-header-row, tr[role="row"]'));
        const headerRows = rows.filter(function (row) {
            return Array.from(row.querySelectorAll('th, [role="columnheader"]')).length > 0;
        });
        if (!headerRows.length) return [];
        const leafRow = headerRows.slice().sort(function (a, b) {
            return b.querySelectorAll('th, [role="columnheader"]').length - a.querySelectorAll('th, [role="columnheader"]').length;
        })[0];
        const res = Array.from(leafRow.querySelectorAll('th, [role="columnheader"]'));
        table._cachedQueueLeafHeaders = res;
        return res;
    },

    queueHeaderCell(row, label, occurrence) {
        const table = row && row.closest ? row.closest('table, mat-table') : null;
        if (!table) return null;
        const headers = this.queueLeafHeaders(table);
        const wanted = String(label || '').replace(/\s+/g, ' ').trim().toLowerCase();
        const matches = headers.filter(function (h) {
            return String(h.innerText || h.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase() === wanted;
        });
        const header = matches[Math.max(0, Number(occurrence || 0))];
        if (!header) return null;

        // Prefer the shared Material/CDK column class when it exists.
        const headerClasses = typeof header.className === 'string' ? header.className.split(/\s+/).filter(Boolean) : [];
        for (const cls of headerClasses) {
            if (!/^(mat|cdk)-column-/.test(cls)) continue;
            const cell = row.querySelector('.' + cls);
            if (cell) return cell;
        }

        // Geometry is the authoritative fallback because duplicate leaf labels
        // such as Total and Answered exist in multiple grouped sections.
        const rect = header.getBoundingClientRect ? header.getBoundingClientRect() : null;
        const cells = Array.from(row.querySelectorAll('td.mat-cell, td.mat-mdc-cell, td, [role="cell"]'));
        if (rect && rect.width) {
            const center = rect.left + rect.width / 2;
            const byGeometry = cells.find(function (cell) {
                const r = cell.getBoundingClientRect ? cell.getBoundingClientRect() : null;
                return r && r.width && center >= r.left - 2 && center <= r.right + 2;
            });
            if (byGeometry) return byGeometry;
        }

        // Positional index must align with LEAF headers (not all multi-tier headers),
        // because row cells map 1-to-1 to leaf columns.
        const leafIndex = headers.indexOf(header);
        return leafIndex >= 0 && cells[leafIndex] ? cells[leafIndex] : null;
    },

    queueValue(row, label, occurrence) {
        const cell = this.queueHeaderCell(row, label, occurrence);
        if (!cell) return null;
        const select = cell.querySelector && cell.querySelector('select');
        if (select) return String(select.value || '').trim();
        return String(cell.textContent || cell.innerText || '').replace(/\s+/g, ' ').trim();
    },

    parseMetricRecord(raw) {
        if (raw === null || raw === undefined || String(raw).trim() === '') {
            return { raw: raw, value: null, state: "MISSING", isValid: false };
        }
        const clean = String(raw).replace(/,/g, '').trim();
        const n = parseFloat(clean);
        if (isNaN(n)) {
            return { raw: raw, value: null, state: "MALFORMED", isValid: false };
        }
        if (n === 0) {
            return { raw: raw, value: 0, state: "VALID_ZERO", isValid: true };
        }
        return { raw: raw, value: n, state: "VALID_NONZERO", isValid: true };
    },

    readQueues() {
        if (!this.isAllowedHost()) return [];
        const table = this.findQueueTable();
        if (!table) return [];
        table._cachedQueueLeafHeaders = null;
        const rows = Array.from(table.querySelectorAll('tr.mat-row, tr.mat-mdc-row, tbody tr')).filter(function (row) {
            return String(row.innerText || row.textContent || '').trim();
        });
        const parse = this.parseMetricRecord.bind(this);
        return rows.map((row, index) => {
            const rawCallsTodayTotal = this.queueValue(row, 'Total', 0);
            const rawCallsTodayAnswered = this.queueValue(row, 'Answered', 0);
            const rawCallsTodayNotAnswered = this.queueValue(row, 'Not Answered', 0);
            const rawInboundMachine = this.queueValue(row, 'Inbound Machine', 0);
            const rawInboundNoAnswer = this.queueValue(row, 'Inbound No Answer', 0) ?? this.queueValue(row, 'No Answer', 0);
            const rawLoggedIn = this.queueValue(row, 'Logged In', 0);
            const rawOnQueueCalls = this.queueValue(row, 'On Queue Calls', 0);
            const rawCallsNowTotal = this.queueValue(row, 'Total', 1);
            const rawWaiting = this.queueValue(row, 'Waiting', 0);
            const rawCallsNowAnswered = this.queueValue(row, 'Answered', 1);
            const rawWaitAverage = this.queueValue(row, 'Average', 0);
            const rawWaitMax = this.queueValue(row, 'Max', 0);
            const rawCalendarEvents = this.queueValue(row, 'Calender Events', 0) || this.queueValue(row, 'Calendar Events', 0);
            const rawOpportunities = this.queueValue(row, 'Opportunities', 0);
            const rawGoals = this.queueValue(row, 'Goals', 0);
            const rawSales = this.queueValue(row, 'Sales', 0);

            return {
                id: row.getAttribute('data-queue-id') || row.getAttribute('data-id') || '',
                rowIndex: index,
                name: this.queueValue(row, 'Name', 0) || '',
                callsTodayTotal: rawCallsTodayTotal ?? '',
                callsTodayAnswered: rawCallsTodayAnswered ?? '',
                callsTodayNotAnswered: rawCallsTodayNotAnswered ?? '',
                inboundMachine: rawInboundMachine ?? '',
                inboundNoAnswer: rawInboundNoAnswer ?? '',
                loggedIn: rawLoggedIn ?? '',
                onQueueCalls: rawOnQueueCalls ?? '',
                callsNowTotal: rawCallsNowTotal ?? '',
                waiting: rawWaiting ?? '',
                callsNowAnswered: rawCallsNowAnswered ?? '',
                waitAverage: rawWaitAverage ?? '',
                waitMax: rawWaitMax ?? '',
                calendarEvents: rawCalendarEvents ?? '',
                opportunities: rawOpportunities ?? '',
                goals: rawGoals ?? '',
                sales: rawSales ?? '',
                // Typed metric validity records:
                _metrics: {
                    callsTodayTotal: parse(rawCallsTodayTotal),
                    callsTodayAnswered: parse(rawCallsTodayAnswered),
                    callsTodayNotAnswered: parse(rawCallsTodayNotAnswered),
                    inboundMachine: parse(rawInboundMachine),
                    inboundNoAnswer: parse(rawInboundNoAnswer),
                    loggedIn: parse(rawLoggedIn),
                    onQueueCalls: parse(rawOnQueueCalls),
                    callsNowTotal: parse(rawCallsNowTotal),
                    waiting: parse(rawWaiting),
                    callsNowAnswered: parse(rawCallsNowAnswered),
                    waitAverage: parse(rawWaitAverage),
                    waitMax: parse(rawWaitMax),
                    calendarEvents: parse(rawCalendarEvents),
                    opportunities: parse(rawOpportunities),
                    goals: parse(rawGoals),
                    sales: parse(rawSales)
                }
            };
        });
    },

    findCampaignTable() {
        if (!this.isAllowedHost()) return null;
        if (typeof window !== "undefined" && window.location && window.location.pathname) {
            const p = String(window.location.pathname).toLowerCase();
            if (p.includes("/manager/live-filters") ||
                p.includes("/manager/queues") ||
                p.includes("/manager/campaigns/edit/") ||
                p.includes("/manager/live-agent-report") ||
                p.includes("/manager/recent-calls") ||
                p.includes("/manager/goals") ||
                p.includes("/manager/opportunities")) {
                this._cachedCampaignTable = null;
                return null;
            }
        }
        const isAttached = typeof document !== "undefined" && (
            (document.body && typeof document.body.contains === "function")
                ? document.body.contains(this._cachedCampaignTable)
                : (typeof document.contains === "function" ? document.contains(this._cachedCampaignTable) : false)
        );
        if (this._cachedCampaignTable && isAttached) {
            const hasRows = this._cachedCampaignTable.querySelector("tr.mat-row, tr.mat-mdc-row, mat-row, tr[mat-row], [role='row'].mat-row, [role='row'].mat-mdc-row");
            if (hasRows) return this._cachedCampaignTable;
        }
        const rawTables = Array.from(document.querySelectorAll("table, mat-table, [role='table']"));
        if (!rawTables.length) {
            this._cachedCampaignTable = null;
            return null;
        }
        for (const table of rawTables) {
            // Strictly exclude CT Operations Monitor dashboard elements, modals, and hidden frames
            if (table.closest && (
                table.closest("#ct-operations-dashboard, #ct-operations-dashboard-east2, [id^='ct-operations-dashboard'], .ct-dashboard, #ct-operations-root, iframe, [id^='ct-operations-hidden-']") ||
                (table.className && String(table.className).includes("ct-active-summary-table"))
            )) {
                continue;
            }
            const text = String(table.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
            // Reject Queue or Live-Filters tables masquerading during SPA route switches
            const looksQueue = (/calls \(today\)|calls today/.test(text) && /agents \(now\)|agents now|on queue calls/.test(text));
            const looksLiveFilters = /ignore time zone count|change log/.test(text) && !/outbound|human|channels|per agent/.test(text);
            if (looksQueue || looksLiveFilters) continue;

            // Check for native CallTools table markers: headers, rows, or characteristic classes
            const hasNativeHeaders = Boolean(table.querySelector("th.cdk-column-name, th.cdk-column-outbound, th.mat-header-cell, tr.mat-header-row, tr.mat-mdc-header-row, mat-header-row"));
            const hasNativeRows = Boolean(table.querySelector("tr.mat-row, tr.mat-mdc-row, mat-row, tr[mat-row], [role='row'].mat-row, [role='row'].mat-mdc-row"));

            if (hasNativeHeaders || hasNativeRows || /campaign|contacts|channels|outbound|human/.test(text)) {
                this._cachedCampaignTable = table;
                return table;
            }
        }
        this._cachedCampaignTable = null;
        return null;
    },

    readCampaigns() {
        if (!this.isAllowedHost()) return [];
        const table = this.findCampaignTable ? this.findCampaignTable() : null;
        if (!table) return [];
        table._cachedCampaignLeafHeaders = null;
        table._cachedActiveClass = undefined;
        const selector = "tr.mat-row, tr.mat-mdc-row, mat-row, tr[mat-row], tbody tr, [role='row'].mat-row, [role='row'].mat-mdc-row";
        const allRows = Array.from(table.querySelectorAll(selector));
        const rows = allRows.filter(function (row) {
            return !row.closest("thead") && !row.querySelector("th") && !row.matches("tr.mat-header-row, tr.mat-mdc-header-row");
        });
        if (!rows.length) return [];
        const parse = this.parseMetricRecord.bind(this);

        return rows.map((row, index) => {
            // 1. Precise Campaign ID Extraction (Stable Numeric ID)
            let id = null;
            const idNode = row.querySelector('[data-campaign-id], [data-id], [data-campaignid]');
            if (idNode) {
                const rawAttr = (idNode.getAttribute("data-campaign-id") || idNode.getAttribute("data-id") || idNode.getAttribute("data-campaignid") || "").trim();
                if (/^[0-9]+$/.test(rawAttr)) id = rawAttr;
            }
            if (!id) {
                const rowAttr = (row.getAttribute("data-ct-east2-campaign-id") || row.getAttribute("data-ct-campaign-id") || row.getAttribute("data-campaign-id") || row.getAttribute("data-id") || "").trim();
                if (/^[0-9]+$/.test(rowAttr)) id = rowAttr;
            }
            if (!id) {
                const cb = row.querySelector("input[type='checkbox'], mat-checkbox");
                if (cb) {
                    const cbVal = (cb.value || cb.getAttribute("value") || cb.getAttribute("data-id") || cb.getAttribute("data-campaign-id") || "").trim();
                    if (/^[0-9]+$/.test(cbVal) && cbVal !== "on" && cbVal !== "true") id = cbVal;
                }
            }
            if (!id) {
                const ngEls = Array.from(row.querySelectorAll("[ng-reflect-router-link], [ng-reflect-href], [ng-reflect-id]"));
                for (const ng of ngEls) {
                    const rLink = ng.getAttribute("ng-reflect-router-link") || ng.getAttribute("ng-reflect-href") || ng.getAttribute("ng-reflect-id") || "";
                    const m = rLink.match(/(?:^|[,/\s])([0-9]{2,10})(?:$|[,/\s])/);
                    if (m && m[1]) { id = m[1]; break; }
                }
            }
            if (!id) {
                const candidates = Array.from(row.querySelectorAll("a[href], button[data-id], [data-campaign-id], [data-id]"));
                for (const el of candidates) {
                    const did = (el.getAttribute("data-campaign-id") || el.getAttribute("data-id") || el.getAttribute("data-campaignid") || "").trim();
                    if (/^[0-9]+$/.test(did)) {
                        id = did;
                        break;
                    }
                    const href = el.getAttribute("href") || "";
                    const m = href.match(/\/(?:campaigns\/(?:edit|members|agent-dashboard-settings|change-logs|preview|overview)|campaign)\/([0-9]+)/i) ||
                        href.match(/[?&](?:campaign|campaign_id|campaignId|logged_in_agents_for_campaign)=([0-9]+)/i);
                    if (m && m[1]) {
                        id = m[1];
                        break;
                    }
                }
            }

            // Detect lead list/file if visibly exposed in native DOM
            let leadList = null;
            const leadListCell = row.querySelector(".cdk-column-lead_file, .cdk-column-contact_list, .cdk-column-lead_pool, [data-column='lead_file'], [data-column='contact_list']");
            if (leadListCell) {
                const txt = String(leadListCell.textContent || leadListCell.innerText || "").trim();
                if (txt) leadList = txt;
            }

            const rawName = this.getByHeader(row, ["name"], ["cdk-column-name", "cdk-column-campaign__name"]);
            const active = this.readActiveState(row);
            const rawContacts = this.getByHeader(row, ["count", "contact count", "total contacts", "total"], ["cdk-column-contact_count", "cdk-column-total_saved_contact_count", "cdk-column-contacts"], 0);
            const rawChannels = this.getByHeader(row, ["per agent", "channels per agent", "channels"], ["cdk-column-channels", "cdk-column-campaign__channels_per_agent"]);
            const rawWaitNow = this.getByHeader(row, ["agent wait", "wait now", "now"], ["cdk-column-wait_now", "cdk-column-cached_now_avg_wait_time"]);
            const rawWaitToday = this.getByHeader(row, ["today"], ["cdk-column-wait_today", "cdk-column-recent_avg_wait_time", "cdk-column-cached_today_avg_wait_time"]);
            const rawOutbound = this.getByHeader(row, ["outbound", "outbound calls", "total"], ["cdk-column-outbound", "cdk-column-calls_outbound", "cdk-column-calls_today"], 1);
            const rawHuman = this.getByHeader(row, ["human"], ["cdk-column-human", "cdk-column-calls_outbound_human"]);
            const rawMachine = this.getByHeader(row, ["machine"], ["cdk-column-machine", "cdk-column-calls_outbound_machine"]);
            const rawAgentConnect = this.getByHeader(row, ["to agents", "agent connect", "agent connects"], ["cdk-column-agent_connect", "cdk-column-calls_outbound_agent_connect"]);
            const rawAbandoned = this.getByHeader(row, ["abandoned"], ["cdk-column-abandoned", "cdk-column-calls_outbound_abandoned"]);
            const rawNoAnswer = this.getByHeader(row, ["no ans", "no answer"], ["cdk-column-no_answer", "cdk-column-calls_outbound_noanswer"]);
            const rawBusy = this.getByHeader(row, ["busy"], ["cdk-column-busy", "cdk-column-calls_outbound_busy"]);
            const rawFailed = this.getByHeader(row, ["failed"], ["cdk-column-failed", "cdk-column-calls_outbound_failed"]);

            // Agent state columns are not exposed on the native CallTools Campaigns table.
            // If present in another view or custom layout, extract them; otherwise preserve null (unavailable)
            // so dashboard.js never fabricates 0 or triggers false agent capacity alerts.
            const rawLoggedIn = this.getByHeader(row, ["logged in", "logged-in"], ["cdk-column-logged_in", "cdk-column-cached_logged_in_agents"]);
            const rawWaiting = this.getByHeader(row, ["waiting"], ["cdk-column-waiting_agents", "cdk-column-cached_waiting_agents"]);
            const rawOnCall = this.getByHeader(row, ["on call", "on-call"], ["cdk-column-phone_call_agents", "cdk-column-cached_phone_call_agents"]);
            const rawPostCall = this.getByHeader(row, ["post call", "wrap up"], ["cdk-column-post_call_wrap_up_agents", "cdk-column-cached_post_call_wrap_up_agents"]);
            const rawSales = this.getByHeader(row, ["sales", "sale", "sales (today)", "sales today"], ["mat-column-sales", "cdk-column-sales", "cdk-column-sales_today", "cdk-column-campaign__sales"]);
            const rawGoals = this.getByHeader(
                row,
                ["goals", "goal", "goals (today)", "goals today", "conversions"],
                [
                    "mat-column-goals",
                    "cdk-column-goals",
                    "cdk-column-goals_today",
                    "cdk-column-campaign__goals",
                    "cdk-column-conversions"
                ]
            );

            // Live Filter discovery (Stage 3 & Phase 13)
            let rawLiveFilter = this.getByHeader(
                row,
                ["live filter", "filter", "active filter", "assigned filter"],
                ["cdk-column-live_filter", "cdk-column-filter", "cdk-column-campaign__live_filter", "cdk-column-campaign__filter"]
            );
            let filterSource = rawLiveFilter ? "TABLE_COLUMN" : "DOM_UNAVAILABLE";
            if (!rawLiveFilter) {
                const filterCell = row.querySelector("[data-column='live_filter'], [data-column='filter'], .cdk-column-live_filter, .cdk-column-filter, [class*='column-filter'], [class*='column-live_filter']");
                if (filterCell) {
                    const sel = filterCell.querySelector("select");
                    rawLiveFilter = sel ? String(sel.value || "").trim() : String(filterCell.innerText || filterCell.textContent || "").trim();
                    if (rawLiveFilter) filterSource = "TABLE_CELL";
                }
            }
            if (!rawLiveFilter && (row.getAttribute("data-live-filter") || row.getAttribute("data-filter"))) {
                rawLiveFilter = String(row.getAttribute("data-live-filter") || row.getAttribute("data-filter")).trim();
                if (rawLiveFilter) filterSource = "ROW_ATTRIBUTE";
            }
            if (!rawLiveFilter && typeof document !== "undefined") {
                const editForm = document.querySelector("select[name='live_filter'], mat-select[formcontrolname*='filter'], mat-select[formcontrolname*='live_filter']");
                if (editForm && id && editForm.closest && editForm.closest(`[data-campaign-id='${id}']`)) {
                    rawLiveFilter = String(editForm.value || editForm.innerText || editForm.textContent || "").trim();
                    if (rawLiveFilter) filterSource = "EDIT_FORM";
                }
            }
            // Check active CDK overlays or modals on page for campaign edit drawer (strictly scoped to this campaign)
            if (!rawLiveFilter && typeof document !== "undefined" && id) {
                const overlay = document.querySelector(".cdk-overlay-container, mat-dialog-container, mat-drawer, mat-sidenav, [role='dialog']");
                if (overlay && overlay.querySelector) {
                    const overlayEditForm = overlay.querySelector(`[data-campaign-id='${id}']`) ||
                        (rawName ? overlay.querySelector(`[data-campaign-name='${rawName}']`) : null);
                    if (overlayEditForm) {
                        const ms = overlayEditForm.querySelector("ng-select[formcontrolname*='filter' i], mat-select[formcontrolname*='filter' i], select[name*='filter' i], .ng-value-label, .mat-select-value-text");
                        if (ms) {
                            const txt = String(ms.getAttribute("title") || ms.innerText || ms.textContent || ms.value || "").trim();
                            if (txt && txt !== "None" && txt !== "Unassigned" && !txt.toLowerCase().includes("select")) {
                                rawLiveFilter = txt;
                                filterSource = "ACTIVE_OVERLAY";
                            }
                        }
                    }
                }
            }
            // Check verified registry ONLY by immutable numeric Campaign ID (never infer IDs by campaign name)
            let verifiedTimestamp = null;
            let resolvedFilterId = null;
            let resolvedFilterCount = null;
            const storageObj = (typeof localStorage !== "undefined" ? localStorage : null) || (typeof window !== "undefined" && window.localStorage ? window.localStorage : null);
            let isRegistryStale = false;
            if (!rawLiveFilter && storageObj && id && /^[0-9]+$/.test(String(id).trim())) {
                try {
                    const regKey = "ct_east2_verified_campaign_filters_v1";
                    const regData = JSON.parse(storageObj.getItem(regKey) || "{}");
                    const entry = regData[String(id).trim()] || null;
                    if (entry) {
                        const entryAge = entry.timestamp ? (Date.now() - entry.timestamp) : 0;
                        isRegistryStale = entryAge > 120000;
                        const fVal = entry.liveFilter || entry.filter;
                        if (fVal) {
                            rawLiveFilter = fVal;
                            filterSource = isRegistryStale ? "STALE_REGISTRY" : (entry.source || "VERIFIED_REGISTRY");
                            verifiedTimestamp = entry.timestamp || null;
                        } else if (entry.status === "NONE") {
                            rawLiveFilter = "None";
                            filterSource = isRegistryStale ? "STALE_REGISTRY" : (entry.source || "VERIFIED_REGISTRY");
                            verifiedTimestamp = entry.timestamp || null;
                        }
                        if (entry.filterId) resolvedFilterId = String(entry.filterId).trim();
                        if (entry.filterCount !== undefined && entry.filterCount !== null) resolvedFilterCount = Number(entry.filterCount);
                    }
                } catch (e) { }
            }

            const hasLiveFilter = Boolean(rawLiveFilter && String(rawLiveFilter).trim() !== "" && rawLiveFilter !== "None" && rawLiveFilter !== "Unassigned" && rawLiveFilter !== "—");
            const liveFilter = hasLiveFilter ? String(rawLiveFilter).trim() : null;
            const liveFilterStatus = hasLiveFilter ? "ASSIGNED" : (rawLiveFilter === "None" || rawLiveFilter === "Unassigned" ? "NONE" : "FILTER SOURCE UNAVAILABLE");
            const liveFilterSource = hasLiveFilter ? filterSource : "DOM_UNAVAILABLE";
            const liveFilterConfidence = hasLiveFilter
                ? (isRegistryStale || filterSource === "STALE_REGISTRY" ? "STALE" : "VERIFIED")
                : "UNAVAILABLE";
            const liveFilterTimestamp = verifiedTimestamp || null;

            return {
                id: id || "",
                rawId: id || null,
                leadList: leadList || null,
                rowIndex: index,
                name: rawName,
                active: active,
                contacts: rawContacts,
                channels: rawChannels,
                waitNow: rawWaitNow,
                waitToday: rawWaitToday,
                outbound: rawOutbound,
                human: rawHuman,
                machine: rawMachine,
                agentConnect: rawAgentConnect,
                abandoned: rawAbandoned,
                noAnswer: rawNoAnswer,
                busy: rawBusy,
                failed: rawFailed,
                loggedIn: rawLoggedIn !== "" ? rawLoggedIn : null,
                waiting: rawWaiting !== "" ? rawWaiting : null,
                onCall: rawOnCall !== "" ? rawOnCall : null,
                postCall: rawPostCall !== "" ? rawPostCall : null,
                goals: rawGoals !== "" ? rawGoals : null,
                sales: rawSales !== "" ? rawSales : null,
                liveFilter: liveFilter,
                liveFilterId: resolvedFilterId,
                liveFilterCount: resolvedFilterCount,
                liveFilterStatus: liveFilterStatus,
                liveFilterSource: liveFilterSource,
                liveFilterConfidence: liveFilterConfidence,
                liveFilterTimestamp: liveFilterTimestamp,
                _metrics: {
                    contacts: parse(rawContacts),
                    channels: parse(rawChannels),
                    waitNow: parse(rawWaitNow),
                    waitToday: parse(rawWaitToday),
                    outbound: parse(rawOutbound),
                    human: parse(rawHuman),
                    machine: parse(rawMachine),
                    agentConnect: parse(rawAgentConnect),
                    abandoned: parse(rawAbandoned),
                    noAnswer: parse(rawNoAnswer),
                    busy: parse(rawBusy),
                    failed: parse(rawFailed),
                    loggedIn: parse(rawLoggedIn),
                    waiting: parse(rawWaiting),
                    onCall: parse(rawOnCall),
                    postCall: parse(rawPostCall),
                    goals: parse(rawGoals)
                }
            };
        });
    },

    /**
     * Reads campaign edit form / Targeting section DOM.
     * Extracts campaignId, campaignName, and selected Live Filter.
     * Supports Angular ng-select, mat-select, native select, and combobox.
     */
    readCampaignEditForm(doc) {
        if (!this.isAllowedHost()) return null;
        const targetDoc = (doc && doc.document) ? doc.document : (doc || (typeof document !== "undefined" ? document : null));
        if (!targetDoc || !targetDoc.querySelector) return null;

        // Helper: Ensure element is NOT inside CT Operations Monitor dashboard
        function notDashboard(el) {
            if (!el) return false;
            return !el.closest || !el.closest("#ct-operations-dashboard, [id^='ct-operations-dashboard']");
        }

        // If on non-edit route without explicit edit form container, do not parse
        if (typeof window !== "undefined" && window.location && window.location.pathname) {
            const p = window.location.pathname;
            if (p === "/manager/campaigns" || (p.startsWith("/manager/campaigns") && !p.includes("/campaigns/edit/"))) {
                const hasEditContainer = Boolean(targetDoc.querySelector && Array.from(targetDoc.querySelectorAll("form, .campaign-edit-form, input[name='name']")).some(notDashboard));
                if (!hasEditContainer) return null;
            }
        }

        // 1. Identify Campaign ID
        let campaignId = "";
        if (typeof window !== "undefined" && window.location && window.location.pathname) {
            const match = window.location.pathname.match(/\/campaigns\/edit\/([0-9a-zA-Z_\-]+)/);
            if (match && /^[0-9]+$/.test(match[1])) campaignId = match[1];
        }
        if (!campaignId) {
            const formElements = Array.from(targetDoc.querySelectorAll("[data-campaign-id], [data-id]")).filter(notDashboard);
            for (const el of formElements) {
                const did = (el.getAttribute("data-campaign-id") || el.getAttribute("data-id") || "").trim();
                if (/^[0-9]+$/.test(did)) {
                    campaignId = did;
                    break;
                }
            }
        }
        if (!campaignId) {
            const idInputs = Array.from(targetDoc.querySelectorAll("input[name='id'], input[formcontrolname='id']")).filter(notDashboard);
            for (const el of idInputs) {
                const val = (el.value || el.getAttribute("value") || "").trim();
                if (/^[0-9]+$/.test(val)) {
                    campaignId = val;
                    break;
                }
            }
        }

        // 2. Identify Campaign Name
        let campaignName = "";
        const nameInputs = Array.from(targetDoc.querySelectorAll("input[name='name'], input[formcontrolname='name'], input[id='name']")).filter(notDashboard);
        for (const inp of nameInputs) {
            const val = String(inp.value || inp.getAttribute("value") || "").trim();
            if (val) {
                campaignName = val;
                break;
            }
        }
        if (!campaignName) {
            const headers = Array.from(targetDoc.querySelectorAll("h1, h2, .page-title, .breadcrumb-item.active")).filter(notDashboard);
            for (const headerEl of headers) {
                const txt = (headerEl.innerText || headerEl.textContent || "").trim();
                const m = txt.match(/^Edit\s+Campaign\s*\((.*?)\)$/i) || txt.match(/^Edit\s+(?:Campaign\s+)?\(?(.*?)\)?$/i);
                if (m && (m[1] || m[2])) {
                    campaignName = String(m[1] || m[2] || "").trim();
                    break;
                }
            }
        }

        // 3. Identify Live Filter
        let liveFilter = null;
        let filterSource = "NONE";

        function isValidFilterValue(val) {
            if (!val) return false;
            const s = String(val).trim();
            if (!s || s === "—" || s === "-" || s === "None" || s === "Unassigned") return false;
            const lower = s.toLowerCase();
            if (lower.startsWith("select") || lower === "choose..." || lower === "please select a live filter or bucket") return false;
            if (lower.startsWith("detected:") || lower.includes("calltools operations") || lower.includes("scheduled tasks") || lower.includes("live filter targeting")) return false;
            return true;
        }

        // 0. Extract Filter ID and anchor to Live Filter select from pencil edit link
        let extractedFilterId = null;
        let pencilAnchorSelect = null;
        try {
            const editLinks = Array.from(targetDoc.querySelectorAll("a[href*='live-filter'], a[href*='live_filter'], [data-filter-id]")).filter(notDashboard);
            for (const el of editLinks) {
                const href = el.getAttribute("href") || "";
                const m = href.match(/\/live-filters\/(?:edit\/)?([0-9]+)/i);
                if (m && m[1]) {
                    extractedFilterId = m[1];
                }
                // The pencil edit link is placed directly adjacent to or in the same row/container as the Live Filter control
                const rowOrContainer = (el.closest && el.closest(".form-group, .row, .field, fieldset, section, form, div")) || el.parentElement;
                if (rowOrContainer && notDashboard(rowOrContainer)) {
                    pencilAnchorSelect = rowOrContainer.querySelector("ng-select, mat-select, select");
                    if (pencilAnchorSelect) break;
                }
            }
        } catch (e) { }

        // Helper to parse Angular [ngValue] option value ("23: 4125" -> "4125")
        function extractOptionFilterId(rawVal) {
            if (!rawVal) return null;
            const m = String(rawVal).trim().match(/^(?:[0-9]+:\s*)?([0-9]+)$/);
            return m && m[1] ? m[1] : null;
        }

        // Helper to read value + filterId from native <select> and collect filterCatalog
        let filterCatalog = [];
        let observedNativeFilterSelect = false;
        function readNativeSelectElement(sel) {
            if (!sel || String(sel.tagName || "").toUpperCase() !== "SELECT") return null;
            observedNativeFilterSelect = true;
            const opts = sel.options ? Array.from(sel.options) : [];
            if (opts.length > 0 && filterCatalog.length === 0) {
                opts.forEach(function (o) {
                    const oid = extractOptionFilterId(o.value);
                    const otxt = String(o.text || o.innerText || o.textContent || "").trim();
                    if (oid && otxt) {
                        const mc = otxt.match(/[\(\[]\s*(?:Count|Contacts)\s*:?\s*([0-9,]+)\s*[\)\]]/i);
                        const isNotActive = /\(\s*Not\s+Active\s*\)\s*$/i.test(otxt);
                        const cleanN = otxt
                            .replace(/[\(\[]\s*(?:Count|Contacts)\s*:?\s*[0-9,]+\s*[\)\]]/gi, "")
                            .replace(/\s*\(\s*Not\s+Active\s*\)\s*$/i, "")
                            .trim();
                        if (cleanN) {
                            filterCatalog.push({
                                filterId: oid,
                                name: cleanN,
                                count: mc && mc[1] ? Number(mc[1].replace(/,/g, "")) : null,
                                active: !isNotActive
                            });
                        }
                    }
                });
            }
            if (opts.length > 0) {
                const idx = sel.selectedIndex >= 0 ? sel.selectedIndex : 0;
                const opt = opts[idx];
                const optVal = opt ? (opt.value || sel.value || "") : (sel.value || "");
                const fid = extractOptionFilterId(optVal);
                if (fid && !extractedFilterId) extractedFilterId = fid;
                const text = opt ? String(opt.text || opt.innerText || opt.textContent || "").trim() : "";
                if (isValidFilterValue(text)) return text;
                const fallbackVal = String(optVal).trim();
                if (!/^(?:0:\s*)?null$/i.test(fallbackVal) && !/^[0-9]+:\s*null$/i.test(fallbackVal) && !/^[0-9]+$/.test(fallbackVal) && isValidFilterValue(fallbackVal)) {
                    return fallbackVal;
                }
            } else if (sel.value) {
                const fid = extractOptionFilterId(sel.value);
                if (fid && !extractedFilterId) extractedFilterId = fid;
                const text = String(sel.value).trim();
                if (isValidFilterValue(text)) return text;
            }
            return null;
        }

        // 0B. If pencilAnchorSelect found, extract directly from it!
        if (pencilAnchorSelect) {
            if (String(pencilAnchorSelect.tagName || "").toUpperCase() === "SELECT") {
                const nVal = readNativeSelectElement(pencilAnchorSelect);
                if (nVal) {
                    liveFilter = nVal;
                    filterSource = "NATIVE_SELECT";
                }
            } else {
                const valEl = pencilAnchorSelect.querySelector(".ng-value-label, span[title], span.ng-value, [class*='ng-value-label'], .mat-select-value-text, .mat-select-value") || pencilAnchorSelect.querySelector(".ng-value");
                if (valEl) {
                    const targetEl = (valEl.querySelector && valEl.querySelector(".ng-value-label, span[title]")) || valEl;
                    const fullTitle = String(targetEl.getAttribute("title") || targetEl.getAttribute("aria-label") || "").trim();
                    const innerText = String(targetEl.innerText || targetEl.textContent || "").trim();
                    const bestVal = (fullTitle && isValidFilterValue(fullTitle) && !fullTitle.endsWith("...") && !fullTitle.endsWith("…")) ? fullTitle : innerText;
                    if (isValidFilterValue(bestVal)) {
                        liveFilter = bestVal;
                        filterSource = pencilAnchorSelect.tagName.toLowerCase().includes("mat") ? "MAT_SELECT" : "NG_SELECT";
                    }
                }
                if (!liveFilter) {
                    const inputEl = pencilAnchorSelect.querySelector("input:not([type='hidden'])");
                    if (inputEl) {
                        const inpVal = String(inputEl.getAttribute("title") || inputEl.value || inputEl.getAttribute("value") || "").trim();
                        if (isValidFilterValue(inpVal)) {
                            liveFilter = inpVal;
                            filterSource = "NG_SELECT";
                        }
                    }
                }
            }
        }

        // 0C. Anchor from label "Live Filter" (supports p, label, mat-label, strong, div, span)
        if (!liveFilter) {
            const labels = Array.from(targetDoc.querySelectorAll("label, mat-label, .form-label, strong, b, p, div, span")).filter(notDashboard);
            for (const lbl of labels) {
                const lblText = (lbl.innerText || lbl.textContent || "").trim().toLowerCase();
                if (lblText === "live filter" || lblText === "live filter:" || lblText === "live filter *" || lblText.includes("select a live filter")) {
                    const rowOrContainer = (lbl.closest && lbl.closest(".form-group, .row, .field, fieldset, section, .form-row")) || lbl.parentElement;
                    if (rowOrContainer && notDashboard(rowOrContainer)) {
                        const sel = rowOrContainer.querySelector("select[formcontrolname*='filter' i], ng-select, mat-select, select");
                        if (sel && notDashboard(sel)) {
                            if (String(sel.tagName || "").toUpperCase() === "SELECT") {
                                const nVal = readNativeSelectElement(sel);
                                if (nVal) {
                                    liveFilter = nVal;
                                    filterSource = "NATIVE_SELECT";
                                    break;
                                }
                            } else {
                                const valEl = sel.querySelector(".ng-value-label, span[title], span.ng-value, [class*='ng-value-label'], .mat-select-value-text, .mat-select-value") || sel.querySelector(".ng-value");
                                if (valEl) {
                                    const targetEl = (valEl.querySelector && valEl.querySelector(".ng-value-label, span[title]")) || valEl;
                                    const fullTitle = String(targetEl.getAttribute("title") || targetEl.getAttribute("aria-label") || "").trim();
                                    const innerText = String(targetEl.innerText || targetEl.textContent || "").trim();
                                    const bestVal = (fullTitle && isValidFilterValue(fullTitle) && !fullTitle.endsWith("...") && !fullTitle.endsWith("…")) ? fullTitle : innerText;
                                    if (isValidFilterValue(bestVal)) {
                                        liveFilter = bestVal;
                                        filterSource = sel.tagName.toLowerCase().includes("mat") ? "MAT_SELECT" : "NG_SELECT";
                                        break;
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        // A. Angular ng-select (CallTools standard)
        if (!liveFilter) {
            const ngSelects = Array.from(targetDoc.querySelectorAll("ng-select[formcontrolname*='filter' i], ng-select[name*='filter' i], ng-select[id*='filter' i], ng-select[aria-label*='filter' i], ng-select")).filter(notDashboard);
            for (const ng of ngSelects) {
                const container = ng.closest(".form-group, mat-form-field, .targeting-field, .field, fieldset, section, .row, div") || ng.parentElement;
                const containerText = container ? (container.textContent || "") : "";
                const isFilterSelect = (ng.getAttribute("formcontrolname") && ng.getAttribute("formcontrolname").toLowerCase().includes("filter")) ||
                    (ng.getAttribute("name") && ng.getAttribute("name").toLowerCase().includes("filter")) ||
                    /live\s*filter/i.test(containerText) ||
                    /targeting/i.test(containerText);
                if (!isFilterSelect && ngSelects.length > 1) continue;

                const valEl = ng.querySelector(".ng-value-label, span[title], span.ng-value, [class*='ng-value-label']") || ng.querySelector(".ng-value");
                if (valEl) {
                    const targetEl = (valEl.querySelector && valEl.querySelector(".ng-value-label, span[title]")) || valEl;
                    // Check title or aria-label first (CallTools stores full untruncated name here)
                    const fullTitle = String(targetEl.getAttribute("title") || targetEl.getAttribute("aria-label") || "").trim();
                    const innerText = String(targetEl.innerText || targetEl.textContent || "").trim();
                    const bestVal = (fullTitle && isValidFilterValue(fullTitle) && !fullTitle.endsWith("...") && !fullTitle.endsWith("…")) ? fullTitle : innerText;
                    if (isValidFilterValue(bestVal)) {
                        liveFilter = bestVal;
                        filterSource = "NG_SELECT";
                        break;
                    }
                }
                if (!liveFilter) {
                    const inputEl = ng.querySelector("input:not([type='hidden'])");
                    if (inputEl) {
                        const inpVal = String(inputEl.getAttribute("title") || inputEl.value || inputEl.getAttribute("value") || "").trim();
                        if (isValidFilterValue(inpVal)) {
                            liveFilter = inpVal;
                            filterSource = "NG_SELECT";
                            break;
                        }
                    }
                }
            }
        }

        // B. Angular Material mat-select
        if (!liveFilter) {
            const matSelects = Array.from(targetDoc.querySelectorAll("mat-select[formcontrolname*='filter' i], mat-select[name*='filter' i], mat-select[aria-label*='filter' i], mat-select[placeholder*='filter' i]")).filter(notDashboard);
            for (const ms of matSelects) {
                const valEl = ms.querySelector(".mat-select-value, .mat-select-value-text, .mat-mdc-select-value-text, .mat-select-min-line");
                const valText = valEl ? String(valEl.innerText || valEl.textContent || "").trim() : "";
                if (isValidFilterValue(valText)) {
                    liveFilter = valText;
                    filterSource = "MAT_SELECT";
                    break;
                }
            }
        }

        // C. Standard HTML select (CallTools Campaign Edit native <select formcontrolname="live_filter">)
        if (!liveFilter) {
            const nativeSelects = Array.from(targetDoc.querySelectorAll("select[name*='filter' i], select[id*='filter' i], select[formcontrolname*='filter' i]")).filter(notDashboard);
            for (const sel of nativeSelects) {
                const nVal = readNativeSelectElement(sel);
                if (nVal) {
                    liveFilter = nVal;
                    filterSource = "NATIVE_SELECT";
                    break;
                }
            }
        }

        // D. Targeting section traversal from label
        if (!liveFilter) {
            const labels = Array.from(targetDoc.querySelectorAll("label, mat-label, .form-label, strong, b")).filter(notDashboard);
            for (const lbl of labels) {
                const lblText = (lbl.innerText || lbl.textContent || "").trim().toLowerCase();
                if (lblText === "live filter" || lblText === "live filter:" || lblText.includes("select a live filter")) {
                    const container = (lbl.closest && lbl.closest(".form-group, mat-form-field, .targeting-field, .field, .form-row, .row, fieldset, section")) || lbl.parentElement;
                    if (container && notDashboard(container)) {
                        const valEl = container.querySelector(".ng-value-label, span[title], .mat-select-value-text, .mat-select-value, .selected-item, [role='combobox'] span, [data-value]");
                        if (valEl) {
                            const titleAttr = String(valEl.getAttribute("title") || valEl.getAttribute("aria-label") || "").trim();
                            const txt = String(valEl.innerText || valEl.textContent || "").trim();
                            const chosen = (titleAttr && isValidFilterValue(titleAttr) && !titleAttr.endsWith("...") && !titleAttr.endsWith("…")) ? titleAttr : txt;
                            if (isValidFilterValue(chosen)) {
                                liveFilter = chosen;
                                filterSource = "TARGETING_SECTION";
                                break;
                            }
                        }
                    }
                }
            }
        }

        // Extract Filter ID from pencil edit link if not already found
        if (!extractedFilterId) {
            try {
                const editLinks = Array.from(targetDoc.querySelectorAll("a[href*='live-filter'], a[href*='live_filter'], [data-filter-id]")).filter(notDashboard);
                for (const el of editLinks) {
                    const href = el.getAttribute("href") || "";
                    const m = href.match(/\/live-filters?\/(?:edit\/)?([0-9]+)/i);
                    if (m && m[1]) {
                        extractedFilterId = m[1];
                        break;
                    }
                    const dfid = el.getAttribute("data-filter-id");
                    if (dfid && /^[0-9]+$/.test(dfid)) {
                        extractedFilterId = dfid;
                        break;
                    }
                }
            } catch (e) { }
        }

        if (!campaignId && !liveFilter && !campaignName) return null;

        let filterCount = null;
        let filterActive = true;
        let cleanFilterName = liveFilter;
        if (liveFilter) {
            const mCount = liveFilter.match(/[\(\[]\s*(?:Count|Contacts)\s*:?\s*([0-9,]+)\s*[\)\]]/i);
            if (mCount && mCount[1]) {
                filterCount = Number(mCount[1].replace(/,/g, ""));
                cleanFilterName = liveFilter.replace(/[\(\[]\s*(?:Count|Contacts)\s*:?\s*[0-9,]+\s*[\)\]]/gi, "").trim();
            }
            if (/\(\s*Not\s+Active\s*\)\s*$/i.test(cleanFilterName)) {
                filterActive = false;
                cleanFilterName = cleanFilterName.replace(/\s*\(\s*Not\s+Active\s*\)\s*$/i, "").trim();
            }

            // Cross-reference with title attribute or inventory if filter name ends with ellipsis
            if (cleanFilterName && (cleanFilterName.endsWith("...") || cleanFilterName.endsWith("…") || cleanFilterName.includes("..."))) {
                const prefix = cleanFilterName.replace(/\.{3}$|…$/, "").replace(/\.\.\..*$/, "").trim().toLowerCase();
                const titleMatch = targetDoc.querySelector && Array.from(targetDoc.querySelectorAll(`[title^="${prefix}" i], [aria-label^="${prefix}" i]`)).filter(notDashboard)[0];
                if (titleMatch) {
                    const full = String(titleMatch.getAttribute("title") || titleMatch.getAttribute("aria-label") || "").trim();
                    if (full && !full.endsWith("...") && !full.endsWith("…") && isValidFilterValue(full)) {
                        cleanFilterName = full.replace(/[\(\[]\s*(?:Count|Contacts)\s*:?\s*[0-9,]+\s*[\)\]]/gi, "").trim();
                    }
                }
                if (cleanFilterName.endsWith("...") || cleanFilterName.endsWith("…") || cleanFilterName.includes("...")) {
                    try {
                        const invKey = "ct_east2_live_filters_inventory_v1";
                        const invStorage = typeof localStorage !== "undefined" ? localStorage : (typeof window !== "undefined" ? window.localStorage : null);
                        if (invStorage) {
                            const invData = JSON.parse(invStorage.getItem(invKey) || "{}");
                            const items = invData.items ? Object.values(invData.items) : (Array.isArray(invData) ? invData : []);

                            // 1. If filterId was extracted from edit pencil link, match exact ID
                            let match = null;
                            if (extractedFilterId) {
                                match = items.find(f => f && String(f.id) === String(extractedFilterId));
                            }
                            // 2. Match by unique prefix ONLY when unambiguous (never guess between multiple matching filters)
                            if (!match && prefix) {
                                const candidates = items.filter(f => f && f.name && f.name.toLowerCase().startsWith(prefix));
                                if (candidates.length === 1) {
                                    match = candidates[0];
                                }
                            }
                            if (match) {
                                cleanFilterName = match.name.replace(/[\(\[]\s*(?:Count|Contacts)\s*:?\s*[0-9,]+\s*[\)\]]/gi, "").trim();
                                if (filterCount === null && match.count !== undefined) {
                                    filterCount = Number(match.count);
                                }
                                if (!extractedFilterId && match.id) {
                                    extractedFilterId = String(match.id);
                                }
                            }
                        }
                    } catch (e) { }
                }
            }
        }

        const isAssigned = Boolean(cleanFilterName && isValidFilterValue(cleanFilterName));
        // If we haven't extracted filterId yet, look it up in filterCatalog or ct_east2_filter_id_map_v1
        if (!extractedFilterId && isAssigned) {
            const normClean = cleanFilterName.toLowerCase();
            const catMatch = filterCatalog.find(f => f.name.toLowerCase() === normClean);
            if (catMatch) extractedFilterId = catMatch.filterId;
        }
        const isFormHydrated = Boolean(campaignName && (!observedNativeFilterSelect || filterCatalog.length > 0 || (liveFilter && !isValidFilterValue(liveFilter))));
        return {
            campaignId: campaignId || "unknown",
            campaignName: campaignName || (campaignId ? `Campaign ${campaignId}` : ""),
            liveFilter: isAssigned ? cleanFilterName : null,
            rawLiveFilter: liveFilter,
            filterId: extractedFilterId || null,
            filterCount: filterCount,
            filterActive: filterActive,
            filterCatalog: filterCatalog,
            status: isAssigned ? "ASSIGNED" : (isFormHydrated ? "NONE" : "LOADING"),
            source: filterSource,
            timestamp: Date.now()
        };
    },

    readLiveFilters(doc) {
        if (!this.isAllowedHost()) return [];
        const targetDoc = doc || (typeof document !== "undefined" ? document : null);
        if (!targetDoc) return [];

        let table = null;
        const allTables = Array.from(targetDoc.querySelectorAll("table, [role='table'], mat-table"));
        for (const t of allTables) {
            if (t.closest && t.closest("#ct-operations-dashboard, [id^='ct-operations-dashboard'], iframe")) continue;
            const headerText = (t.innerText || t.textContent || "").toLowerCase();
            if (headerText.includes("count") || headerText.includes("active") || headerText.includes("change log") || t.querySelector(".cdk-column-name, [class*='column-count']")) {
                table = t;
                break;
            }
        }

        const selector = "tr.mat-row, tr.mat-mdc-row, mat-row, tr[mat-row], tbody tr, [role='row'].mat-row, [role='row'].mat-mdc-row";
        let rows = [];
        if (table) {
            rows = Array.from(table.querySelectorAll(selector));
        } else {
            rows = Array.from(targetDoc.querySelectorAll(selector)).filter(function (r) {
                return !r.closest || !r.closest("#ct-operations-dashboard, [id^='ct-operations-dashboard'], iframe");
            });
        }

        const validRows = rows.filter(function (r) {
            return !r.closest("thead") && !r.querySelector("th") && !r.matches("tr.mat-header-row, tr.mat-mdc-header-row");
        });

        if (!validRows.length) return [];

        return validRows.map((row, index) => {
            let filterId = null;
            const rawIdAttr = (row.getAttribute("data-id") || row.getAttribute("data-live-filter-id") || "").trim();
            if (/^[0-9]+$/.test(rawIdAttr)) filterId = rawIdAttr;

            if (!filterId) {
                const actionLinks = Array.from(row.querySelectorAll("a[href], button[data-id]"));
                for (const el of actionLinks) {
                    const did = (el.getAttribute("data-id") || el.getAttribute("data-live-filter-id") || "").trim();
                    if (/^[0-9]+$/.test(did)) {
                        filterId = did;
                        break;
                    }
                    const href = el.getAttribute("href") || "";
                    const m = href.match(/\/live-filters\/(?:edit|preview|change-logs)\/([0-9]+)/i) ||
                        href.match(/[?&](?:filter|filter_id|live_filter)=([0-9]+)/i);
                    if (m && m[1]) {
                        filterId = m[1];
                        break;
                    }
                }
            }

            let name = this.getByHeader ? this.getByHeader(row, ["name", "live filter", "filter name"], ["cdk-column-name", "mat-column-name", "cdk-column-filter_name"]) : null;
            if (!name) {
                const nameEl = row.querySelector(".cdk-column-name, [data-column='name'], a");
                if (nameEl) name = String(nameEl.innerText || nameEl.textContent || "").trim();
            }

            let active = true;
            let activeCell = row.querySelector(".cdk-column-active, [data-column='active'], .mat-column-active");
            if (!activeCell && this.findHeaderIndex && row.cells) {
                const tableEl = row.closest ? row.closest("table, [role='table'], mat-table") : null;
                const activeColIdx = tableEl ? this.findHeaderIndex(tableEl, ["active", "enabled", "status"], ["cdk-column-active", "mat-column-active"]) : -1;
                if (activeColIdx >= 0 && row.cells[activeColIdx]) {
                    activeCell = row.cells[activeColIdx];
                }
            }
            if (!activeCell && row.cells && row.cells.length > 1 && row.cells[1].querySelector("img, mat-icon, input[type='checkbox'], mat-slide-toggle, [role='switch']")) {
                activeCell = row.cells[1];
            }
            if (activeCell) {
                const toggle = activeCell.querySelector("input[type='checkbox'], mat-slide-toggle, [role='switch']");
                if (toggle) {
                    active = toggle.checked || toggle.getAttribute("aria-checked") === "true" || (toggle.classList && toggle.classList.contains("mat-checked"));
                } else {
                    const img = activeCell.querySelector("img");
                    const icon = activeCell.querySelector("mat-icon, [class*='icon']");
                    const imgSig = img ? (String(img.getAttribute("src") || "") + " " + String(img.getAttribute("alt") || "") + " " + String(img.getAttribute("title") || "")).toLowerCase() : "";
                    const iconSig = icon ? (String(icon.innerText || icon.textContent || "") + " " + String(icon.className || "")).toLowerCase() : "";
                    if (imgSig && /(cancel|close|cross|inactive|disabled|false|off|block)/.test(imgSig)) {
                        active = false;
                    } else if (imgSig && /(check|active|enabled|true|done|yes)/.test(imgSig)) {
                        active = true;
                    } else if (iconSig && /(cancel|close|clear|block|remove|inactive)/.test(iconSig)) {
                        active = false;
                    } else if (iconSig && /(check|done|active)/.test(iconSig)) {
                        active = true;
                    } else {
                        const txt = (activeCell.innerText || activeCell.textContent || "").toLowerCase().trim();
                        if (txt === "inactive" || txt === "disabled" || txt === "no" || txt === "false") {
                            active = false;
                        }
                    }
                }
            }

            let count = 0;
            const countRaw = this.getByHeader ? this.getByHeader(row, ["count", "contacts", "contact count"], ["cdk-column-count", "mat-column-count", "cdk-column-contacts"]) : null;
            if (countRaw != null) {
                const parsed = parseInt(String(countRaw).replace(/[^0-9]/g, ""), 10);
                if (!isNaN(parsed)) count = parsed;
            } else {
                const countCell = row.querySelector(".cdk-column-count, [data-column='count']");
                if (countCell) {
                    const parsed = parseInt(String(countCell.innerText || countCell.textContent || "").replace(/[^0-9]/g, ""), 10);
                    if (!isNaN(parsed)) count = parsed;
                }
            }

            let totalCount = count;
            const totalCountRaw = this.getByHeader ? this.getByHeader(row, ["total", "total-count", "ignore time zone", "total count"], ["cdk-column-total-count", "cdk-column-ignore_time_zone_count", "cdk-column-total_count"]) : null;
            if (totalCountRaw != null) {
                const parsed = parseInt(String(totalCountRaw).replace(/[^0-9]/g, ""), 10);
                if (!isNaN(parsed)) totalCount = parsed;
            } else {
                const tcCell = row.querySelector(".cdk-column-total-count, .cdk-column-ignore_time_zone_count, [data-column='total-count']");
                if (tcCell) {
                    const parsed = parseInt(String(tcCell.innerText || tcCell.textContent || "").replace(/[^0-9]/g, ""), 10);
                    if (!isNaN(parsed)) totalCount = parsed;
                }
            }

            const stableId = filterId || (name ? name.toLowerCase().replace(/[^a-z0-9_-]/g, "_") : `filter-${index}`);
            return {
                id: stableId,
                rawId: filterId || null,
                name: name || (filterId ? `Filter ${filterId}` : `Filter ${index + 1}`),
                active: Boolean(active),
                count: count,
                totalCount: totalCount,
                observedAt: Date.now(),
                source: "LIVE_FILTERS_PAGE"
            };
        });
    },

    /**
     * Read-only DOM parser for CallTools /manager/live-agent-report.
     * Extracts agent counters (Goals, Opportunities, Calendar Events), selected Campaign,
     * active Contact ID, Last Call Disposition, and active List Id when visibly populated.
     */
    readLiveAgentReport(doc) {
        const targetDoc = doc || (typeof document !== "undefined" ? document : null);
        if (!targetDoc || !this.isAllowedHost()) return [];
        const rows = Array.from(targetDoc.querySelectorAll("tr.mat-row, tr.mat-mdc-row, mat-row, [role='row'].mat-row, table tr.mat-row, table tr.mat-mdc-row, tbody tr"));
        if (!rows.length) return [];
        const now = Date.now();
        const notDash = (el) => !(el && el.closest && el.closest("#ct-operations-dashboard, #ct-operations-dashboard-east2, [id^='ct-operations-dashboard']"));
        const cleanCell = (row, clsList, headerLabels) => {
            for (const cls of (clsList || [])) {
                const cell = row.querySelector("." + cls);
                if (cell) {
                    const sel = cell.querySelector && cell.querySelector("select");
                    if (sel) {
                        const opts = sel.options ? Array.from(sel.options) : [];
                        const opt = (sel.selectedIndex >= 0 && opts[sel.selectedIndex]) ? opts[sel.selectedIndex] : null;
                        const rawVal = String(sel.value || "").trim();
                        if (!rawVal || /^(?:[0-9]+:\s*)?null$/i.test(rawVal)) return "";
                        const txt = opt ? String(opt.text || opt.innerText || "").trim() : "";
                        return txt || "";
                    }
                    return String(cell.textContent || cell.innerText || "").replace(/\s+/g, " ").trim();
                }
            }
            if (this.getByHeader && headerLabels && headerLabels.length) {
                return this.getByHeader(row, headerLabels, []);
            }
            return "";
        };
        const toInt = (raw) => {
            const s = String(raw == null ? "" : raw).replace(/[^0-9-]/g, "");
            if (!s) return 0;
            const n = parseInt(s, 10);
            return Number.isFinite(n) ? n : 0;
        };
        const toNullableInt = (raw) => {
            if (raw === null || raw === undefined) return null;
            const trimmed = String(raw).trim();
            if (!trimmed) return null;
            const s = trimmed.replace(/[^0-9-]/g, "");
            if (!s) return null;
            const n = parseInt(s, 10);
            return Number.isFinite(n) ? n : null;
        };

        return rows.filter(notDash).map(row => {
            const agentName = cleanCell(row, ["mat-column-full_name", "cdk-column-full_name", "mat-column-agent", "cdk-column-agent"], ["full name", "agent"]);
            if (!agentName) return null;
            const agentId = cleanCell(row, ["mat-column-id", "cdk-column-id", "mat-column-agent-id", "cdk-column-agent-id", "mat-column-user-id", "cdk-column-user-id"], ["id", "agent id", "user id"]) || (row.dataset && (row.dataset.id || row.dataset.agentId || row.dataset.userId)) || null;
            const appUserId = cleanCell(row, ["mat-column-app_user", "cdk-column-app_user", "mat-column-app-user", "cdk-column-app-user"], ["app user", "app_user", "user uuid"]) || (row.getAttribute && (row.getAttribute("data-ct-east2-app-user") || row.getAttribute("data-app-user"))) || (row.dataset && (row.dataset.appUser || row.dataset.appUserId || row.dataset.uuid)) || null;
            const loggedInAttr = row.getAttribute ? row.getAttribute("data-ct-east2-logged-in") : null;
            const loggedIn = loggedInAttr === "true" ? true : (loggedInAttr === "false" ? false : undefined);
            const extension = cleanCell(row, ["mat-column-extension", "cdk-column-extension", "mat-column-ext", "cdk-column-ext"], ["extension", "ext"]) || null;
            const webPhoneStatus = cleanCell(row, ["mat-column-web_phone_status", "cdk-column-web_phone_status", "cdk-column-web-phone-status"], ["web phone status", "web phone"]);
            const webPhoneModifiedOn = cleanCell(row, ["mat-column-web_phone_status_modified_on", "cdk-column-web_phone_status_modified_on"], ["web phone status modified on"]);
            const readyStr = cleanCell(row, ["mat-column-ready", "cdk-column-ready"], ["ready"]);
            const readyLow = String(readyStr || "").trim().toLowerCase();
            const ready = (readyLow === "true" || readyLow === "yes") ? true : ((readyLow === "false" || readyLow === "no") ? false : null);
            const readySince = cleanCell(row, ["mat-column-ready_since", "cdk-column-ready_since"], ["ready since"]);
            const agentStatus = cleanCell(row, ["mat-column-agent_status", "cdk-column-agent_status", "cdk-column-agent-status", "cdk-column-status"], ["agent status", "status"]);
            const agentStatusDuration = cleanCell(row, ["mat-column-agent_status_duration", "cdk-column-agent_status_duration", "cdk-column-agent-status-duration", "cdk-column-duration"], ["agent status duration", "duration"]);
            const statusModifiedOn = cleanCell(row, ["mat-column-agent_status_modified_on", "cdk-column-agent_status_modified_on"], ["agent status modified on"]);
            const campaignName = cleanCell(row, ["mat-column-campaign_name", "cdk-column-campaign_name"], ["campaign name"]);
            const currentContact = cleanCell(row, ["mat-column-current_contact", "cdk-column-current_contact"], ["current contact"]);
            const liveCallsRaw = cleanCell(row, [
                "mat-column-live_calls_count", "cdk-column-live_calls_count",
                "mat-column-live_calls", "cdk-column-live_calls",
                "cdk-column-live-calls-count", "mat-column-live-calls-count",
                "cdk-column-live-calls", "mat-column-live-calls"
            ], ["live calls count", "live calls", "active calls"]);
            const liveCallsCount = toNullableInt(liveCallsRaw);
            const liveCampaignCallsCount = toNullableInt(cleanCell(row, ["mat-column-live_campaign_calls_count", "cdk-column-live_campaign_calls_count"], ["live campaign calls count"]));
            const liveQueueCallsCount = toNullableInt(cleanCell(row, ["mat-column-live_queue_calls_count", "cdk-column-live_queue_calls_count"], ["live queue calls count"]));
            const liveInboundCallsCount = toNullableInt(cleanCell(row, ["mat-column-live_inbound_calls_count", "cdk-column-live_inbound_calls_count"], ["live inbound calls count"]));
            const callsToday = toInt(cleanCell(row, ["mat-column-calls", "cdk-column-calls", "cdk-column-calls-today"], ["calls", "calls today"]));
            const callsOutbound = toInt(cleanCell(row, ["mat-column-calls_outbound", "cdk-column-calls_outbound"], ["calls outbound"]));
            const callsOutboundConnected = toInt(cleanCell(row, ["mat-column-calls_outbound_connected", "cdk-column-calls_outbound_connected"], ["calls outbound connected"]));
            const callsInbound = toInt(cleanCell(row, ["mat-column-calls_inbound", "cdk-column-calls_inbound"], ["calls inbound"]));
            const lastCallDisposition = cleanCell(row, ["mat-column-last_call_disposition_id", "cdk-column-last_call_disposition_id"], ["last call disposition"]);
            const goalsCount = toInt(cleanCell(row, ["mat-column-goals", "cdk-column-goals", "cdk-column-goals-count"], ["goals", "goals count"]));
            const opportunitiesCount = toInt(cleanCell(row, ["mat-column-opportunities", "cdk-column-opportunities"], ["opportunities"]));
            const calendarEventsCount = toInt(cleanCell(row, ["mat-column-calendar_events", "cdk-column-calendar_events"], ["calendar events"]));
            const connectorClicksCount = toInt(cleanCell(row, ["mat-column-connector_button_clicks", "cdk-column-connector_button_clicks"], ["connector button clicks"]));
            const listId = cleanCell(row, ["mat-column-list-id", "cdk-column-list-id"], ["list id"]);
            const campaignModifiedOn = cleanCell(row, ["mat-column-campaign_modified_on", "cdk-column-campaign_modified_on"], ["campaign modified on"]);

            return {
                agentName,
                agentId: agentId || null,
                appUserId: appUserId || null,
                loggedIn: loggedIn,
                extension: extension || null,
                webPhoneStatus: webPhoneStatus || null,
                webPhoneModifiedOn: webPhoneModifiedOn || null,
                ready: ready,
                readyRaw: readyStr || null,
                readySince: readySince || null,
                campaignName: campaignName || null,
                currentContact: currentContact || null,
                agentStatus: agentStatus || null,
                agentStatusDuration: agentStatusDuration || null,
                statusModifiedOn: statusModifiedOn || null,
                liveCallsRaw: liveCallsRaw || null,
                liveCallsCount,
                liveCampaignCallsCount,
                liveQueueCallsCount,
                liveInboundCallsCount,
                callsToday,
                callsOutbound,
                callsOutboundConnected,
                callsInbound,
                lastCallDisposition: lastCallDisposition || null,
                goalsCount,
                opportunitiesCount,
                calendarEventsCount,
                connectorClicksCount,
                listId: listId || null,
                campaignModifiedOn: campaignModifiedOn || null,
                observedAt: now,
                source: "LIVE_AGENT_REPORT_DOM"
            };
        }).filter(Boolean);
    },

    /**
     * Read-only DOM parser for CallTools /manager/recent-calls.
     * Captures exact Start, End, Duration, Campaign, Contact ID, User, Call Disposition, and Live Filter.
     */
    readRecentCalls(doc) {
        const targetDoc = doc || (typeof document !== "undefined" ? document : null);
        if (!targetDoc || !this.isAllowedHost()) return [];
        const rows = Array.from(targetDoc.querySelectorAll("tr.mat-row, tr.mat-mdc-row, mat-row, [role='row'].mat-row, table tr.mat-row, table tr.mat-mdc-row, tbody tr"));
        if (!rows.length) return [];
        const now = Date.now();
        const notDash = (el) => !(el && el.closest && el.closest("#ct-operations-dashboard, #ct-operations-dashboard-east2, [id^='ct-operations-dashboard']"));
        const readCol = (row, clsList, headerLabels) => {
            for (const cls of (clsList || [])) {
                const cell = row.querySelector("." + cls);
                if (cell) return String(cell.textContent || cell.innerText || "").replace(/\s+/g, " ").trim();
            }
            return (this.getByHeader && headerLabels) ? this.getByHeader(row, headerLabels, []) : "";
        };

        return rows.filter(notDash).map(row => {
            const contactId = readCol(row, ["cdk-column-contact", "mat-column-contact"], ["contact"]);
            const campaignName = readCol(row, ["cdk-column-campaign", "mat-column-campaign"], ["campaign"]);
            const agentName = readCol(row, ["cdk-column-app_user", "mat-column-app_user", "cdk-column-user"], ["user"]);
            const callDisposition = readCol(row, ["cdk-column-call_disposition", "mat-column-call_disposition"], ["call disposition"]);
            const systemDisposition = readCol(row, ["cdk-column-system_disposition", "mat-column-system_disposition"], ["system dispo"]);
            const callType = readCol(row, ["cdk-column-call_type", "mat-column-call_type"], ["call type"]);
            const startTimeText = readCol(row, ["cdk-column-start", "mat-column-start"], ["start"]);
            const endTimeText = readCol(row, ["cdk-column-end", "mat-column-end"], ["end"]);
            const durationText = readCol(row, ["cdk-column-duration", "mat-column-duration"], ["duration"]);
            const callLengthText = readCol(row, ["cdk-column-billsec", "mat-column-billsec", "cdk-column-call_length", "mat-column-call-length"], ["call length"]);
            const liveFilter = readCol(row, ["cdk-column-live_filter", "mat-column-live_filter"], ["live filter"]);
            const transferredTo = readCol(row, ["cdk-column-transferred_to", "mat-column-transferred_to"], ["transferred to"]);
            const queueName = readCol(row, ["cdk-column-queue", "mat-column-queue"], ["queue"]);
            const createdOnText = readCol(row, ["cdk-column-created_on", "mat-column-created_on"], ["created on"]);
            if (!contactId && !startTimeText && !createdOnText) return null;

            // Extract any native immutable call identifier exposed by row attributes or action controls
            let callId = (row.getAttribute && (row.getAttribute("data-ct-east2-call-id") || row.getAttribute("data-call-id") || row.getAttribute("data-call-uuid") || row.getAttribute("data-id") || row.getAttribute("data-record-id"))) || null;
            if (!callId && row.querySelectorAll) {
                const ctrlEls = Array.from(row.querySelectorAll("a[href], [routerlink], [ng-reflect-router-link], button[data-id], button[data-call-id], a[data-call-id]"));
                for (const el of ctrlEls) {
                    const direct = (el.getAttribute && (el.getAttribute("data-call-id") || el.getAttribute("data-call-uuid") || el.getAttribute("data-id"))) || "";
                    if (direct && /^[a-z0-9_-]{4,}$/i.test(direct.trim())) { callId = direct.trim(); break; }
                    const hrefVal = (el.getAttribute && (el.getAttribute("href") || el.getAttribute("routerlink") || el.getAttribute("ng-reflect-router-link"))) || "";
                    const mHref = hrefVal.match(/\/(?:calls?|recent-calls|recordings)\/([a-z0-9_-]{5,})/i);
                    if (mHref) { callId = mHref[1]; break; }
                }
            }

            const isSaleDisposition = Boolean(callDisposition && /\b(sale|sold)\b/i.test(callDisposition));
            return {
                callId: callId ? String(callId).trim() : null,
                contactId: contactId || null,
                campaignName: campaignName || null,
                agentName: agentName || null,
                callDisposition: callDisposition || null,
                systemDisposition: systemDisposition || null,
                callType: callType || null,
                startTimeText: startTimeText || null,
                endTimeText: endTimeText || null,
                durationText: durationText || null,
                callLengthText: callLengthText || null,
                liveFilter: liveFilter || null,
                transferredTo: transferredTo || null,
                queueName: queueName || null,
                createdOnText: createdOnText || null,
                isSaleDisposition,
                observedAt: now,
                source: "RECENT_CALLS_DOM"
            };
        }).filter(Boolean);
    },

    /**
     * Read-only metadata parser for /manager/recent-calls filter chips & pagination state.
     * Exposes whether Call Disposition: SALE and Today's Calls Only: true are visibly applied,
     * plus visible pagination coverage so multi-page or >100 record gaps are disclosed honestly.
     */
    readRecentCallsMeta(doc) {
        const targetDoc = doc || (typeof document !== "undefined" ? document : null);
        if (!targetDoc || !this.isAllowedHost()) return null;
        const notDash = (el) => !(el && el.closest && el.closest("#ct-operations-dashboard, #ct-operations-dashboard-east2, [id^='ct-operations-dashboard']"));
        const now = Date.now();

        const chipTexts = Array.from(targetDoc.querySelectorAll("mat-chip, .mat-chip, .mat-mdc-chip, [class*='filter-chip'], [class*='mat-standard-chip']"))
            .filter(notDash)
            .map(el => String(el.innerText || el.textContent || "").replace(/\s*(cancel|close|✕|×)\s*$/i, "").replace(/\s+/g, " ").trim())
            .filter(Boolean);

        const hasSaleDispositionFilter = chipTexts.some(t => /call\s*disposition\s*:\s*sale\b/i.test(t));
        const hasTodayOnlyFilter = chipTexts.some(t => /today'?s\s*calls\s*only\s*:\s*(true|yes|1)\b/i.test(t));

        let totalResultsCount = null;
        const totalEl = Array.from(targetDoc.querySelectorAll(".paginator-total, [class*='paginator-total'], .mat-paginator-range-label"))
            .filter(notDash)[0];
        if (totalEl) {
            const txt = String(totalEl.innerText || totalEl.textContent || "").replace(/\s+/g, " ").trim();
            const mRes = txt.match(/([0-9,]+)\s*results?/i) || txt.match(/of\s+([0-9,]+)/i);
            if (mRes) {
                const n = parseInt(mRes[1].replace(/,/g, ""), 10);
                if (Number.isFinite(n)) totalResultsCount = n;
            }
        }

        let currentPage = 1;
        const pageBtns = Array.from(targetDoc.querySelectorAll(".paginator button, .paginator a, .pagination button, .pagination a"))
            .filter(notDash);
        for (const btn of pageBtns) {
            const cls = String(btn.className || "").toLowerCase();
            const txt = String(btn.innerText || btn.textContent || "").trim();
            if ((cls.includes("active") || cls.includes("current") || cls.includes("selected") || btn.getAttribute("aria-current") === "page") && /^[0-9]+$/.test(txt)) {
                currentPage = parseInt(txt, 10) || 1;
                break;
            }
        }
        const nextBtn = pageBtns.find(b => /next/i.test(String(b.innerText || b.getAttribute("aria-label") || "")));
        const hasNextPage = Boolean(nextBtn && !nextBtn.disabled && nextBtn.getAttribute("aria-disabled") !== "true" && !String(nextBtn.className || "").toLowerCase().includes("disabled"));

        let pageSize = null;
        const pageControls = Array.from(targetDoc.querySelectorAll(".paginator-page-controls, .mat-paginator-page-size-select")).filter(notDash)[0];
        if (pageControls && typeof pageControls.querySelector === "function") {
            const activeSize = pageControls.querySelector(".mat-select-value-text, .selected, [aria-selected='true'], select");
            const sizeTxt = activeSize ? String(activeSize.value || activeSize.innerText || activeSize.textContent || "").trim() : "";
            if (/^[0-9]+$/.test(sizeTxt)) pageSize = parseInt(sizeTxt, 10);
        }

        const visibleRows = targetDoc.querySelectorAll("table tr.mat-row, table tr.mat-mdc-row, mat-row, [role='row'].mat-row").length;
        const partialPagination = Boolean(hasNextPage || currentPage > 1 || (totalResultsCount !== null && totalResultsCount > visibleRows));

        return {
            dialer: "EAST-2",
            filterChips: chipTexts,
            hasSaleDispositionFilter,
            hasTodayOnlyFilter,
            totalResultsCount,
            visibleRowCount: visibleRows,
            currentPage,
            pageSize,
            hasNextPage,
            partialPagination,
            observedAt: now,
            source: "RECENT_CALLS_DOM"
        };
    },

    /**
     * Read-only DOM parser for naturally opened CallTools Edit Contact modal / page and its right-side Tags panel.
     * Strictly verifies exact numeric Contact ID and requires the dedicated Tags panel heading before extracting tags,
     * preventing Phone Numbers badges (DNC, FDNC, DO NOT SMS, MOBILE) from ever being misread as contact tags.
     */
    readContactTagsDialog(doc) {
        const targetDoc = doc || (typeof document !== "undefined" ? document : null);
        if (!targetDoc || !this.isAllowedHost()) return null;
        const notDash = (el) => !(el && el.closest && el.closest("#ct-operations-dashboard, #ct-operations-dashboard-east2, [id^='ct-operations-dashboard']"));
        const now = Date.now();

        const path = (typeof window !== "undefined" && window.location && window.location.pathname) ? window.location.pathname : "";
        const dialogs = Array.from(targetDoc.querySelectorAll("mat-dialog-container, [role='dialog'], .cdk-overlay-pane, .modal-dialog, .modal, [class*='modal'], [class*='dialog'], app-contact-edit, app-contact-detail, app-contact-dialog"))
            .filter(notDash)
            .filter(el => {
                const txt = String(el.innerText || el.textContent || "");
                return /edit\s*contact|contact\s*details|\btags\b/i.test(txt);
            });

        // Corroborate with Edit Contact heading if present
        const editContactHeadings = Array.from(targetDoc.querySelectorAll("h1, h2, h3, h4, h5, .title, [class*='title'], [class*='header'], div, span"))
            .filter(notDash)
            .filter(el => /^\s*edit\s*contact\s*$/i.test(String(el.innerText || el.textContent || "").trim()));
        for (const h of editContactHeadings) {
            const wrap = h.closest && h.closest(".modal-dialog, .modal, [role='dialog'], mat-dialog-container, .cdk-overlay-pane, [class*='dialog'], [class*='modal'], [class*='drawer']");
            if (wrap && notDash(wrap) && !dialogs.includes(wrap)) {
                dialogs.push(wrap);
            }
        }

        const rootContainers = dialogs.length
            ? dialogs
            : (/\/manager\/contacts\b/i.test(path) ? [targetDoc.body].filter(Boolean) : []);
        if (!rootContainers.length) return null;

        const cleanTagText = (raw) => String(raw || "")
            .replace(/\s*(cancel|close|clear|remove|delete|×|✕|✖)\s*$/i, "")
            .replace(/\s+/g, " ")
            .trim();

        for (const container of rootContainers) {
            // 1. Extract exact numeric Contact ID inside this container or URL
            let contactId = null;
            const urlMatch = String(path || "").match(/\/manager\/contacts\/(?:edit\/)?([0-9]{4,})/i);
            if (urlMatch) contactId = urlMatch[1];

            if (!contactId) {
                const attrCid = container.getAttribute && (container.getAttribute("data-contact-id") || container.getAttribute("data-id"));
                if (attrCid && /^[0-9]{4,}$/.test(attrCid.trim())) contactId = attrCid.trim();
            }

            // Look for labelled "ID" field inside Edit Contact form ("ID \n 55996367" or input[name="id"])
            if (!contactId) {
                const idInput = container.querySelector("input[name='id'], input[formcontrolname='id']");
                if (idInput && /^[0-9]{4,}$/.test(String(idInput.value || "").trim())) {
                    contactId = String(idInput.value).trim();
                }
            }
            if (!contactId) {
                const allEls = Array.from(container.querySelectorAll("div, span, p, td, th, label, mat-form-field"));
                for (const el of allEls) {
                    const txt = String(el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
                    const m = txt.match(/^(?:contact\s*)?id\s*[:#]?\s*([0-9]{5,})$/i);
                    if (m) { contactId = m[1]; break; }
                    if (/^(?:contact\s*)?id\s*[:#]?$/i.test(txt)) {
                        const nextSib = el.nextElementSibling;
                        const sibTxt = nextSib ? String(nextSib.innerText || nextSib.textContent || "").trim() : "";
                        if (/^[0-9]{5,}$/.test(sibTxt)) { contactId = sibTxt; break; }
                    }
                }
            }
            if (!contactId) {
                const fullText = String(container.innerText || container.textContent || "");
                // Match ID preceded by newline or space, but NOT preceded by List/Source/Campaign
                const lineMatch = fullText.match(/(?:^|\r?\n|[\s,;|])(?<!(?:list|source|campaign|queue|user)\s*)ID\s*[:\t\r\n ]+\s*([0-9]{5,})\b/i);
                if (lineMatch) contactId = lineMatch[1];
            }
            if (!contactId || !/^[0-9]{4,}$/.test(contactId)) continue;

            // Optional List ID input (corroborating metadata only — never replaces Tags)
            let listIdField = null;
            const listInput = Array.from(container.querySelectorAll("input, [data-field='list_id']")).find(inp => {
                const nm = String((inp.getAttribute && (inp.getAttribute("name") || inp.getAttribute("formcontrolname"))) || "").toLowerCase();
                if (nm === "list_id" || nm === "listid") return true;
                const lbl = inp.closest && inp.closest("mat-form-field, .form-group, div") && inp.closest("mat-form-field, .form-group, div").querySelector("label, mat-label");
                return Boolean(lbl && /^list\s*id$/i.test(String(lbl.innerText || lbl.textContent || "").trim()));
            });
            if (listInput) {
                const lv = String(listInput.value !== undefined ? listInput.value : (listInput.innerText || "")).trim();
                if (lv) listIdField = lv;
            }

            // 2. Locate dedicated right-side Tags panel ONLY (reject Phone Numbers pane!)
            let tagsPanel = null;
            const CHIP_SELECTOR = "mat-chip, mat-chip-row, mat-basic-chip, .mat-chip, .mat-mdc-chip, .mat-mdc-chip-row, [class*='tag-chip'], [class*='tag-pill'], [class*='tag-item'], [class*='tag-badge'], [class*='tag'], [class*='chip'], .badge, .pill";
            const headingCandidates = Array.from(container.querySelectorAll("h1, h2, h3, h4, h5, strong, .title, .panel-title, .drawer-title, [class*='header'], span, div"));
            for (const h of headingCandidates) {
                if (h.children && h.children.length > 2) continue;
                const hTxt = String(h.innerText || h.textContent || "").replace(/\s+/g, " ").trim();
                if (/^tags$/i.test(hTxt)) {
                    // Walk up parents to find the tags panel containing the chips or drawer container
                    let cur = h.parentElement;
                    let candidatePanel = null;
                    while (cur && cur !== container) {
                        const curTxt = String(cur.innerText || cur.textContent || "");
                        if (/phone\s*numbers/i.test(curTxt)) break; // Skip phone pane
                        const chips = cur.querySelectorAll ? cur.querySelectorAll(CHIP_SELECTOR) : [];
                        if (chips.length > 0) {
                            candidatePanel = cur;
                            break;
                        }
                        if (!candidatePanel && cur.parentElement === container) {
                            candidatePanel = cur;
                        }
                        cur = cur.parentElement;
                    }
                    if (candidatePanel) {
                        tagsPanel = candidatePanel;
                        break;
                    }
                }
            }
            if (!tagsPanel) {
                tagsPanel = container.querySelector("[data-tags-panel], .contact-tags-panel, .tags-drawer, app-contact-tags");
            }

            if (!tagsPanel) {
                return {
                    dialer: "EAST-2",
                    contactId,
                    tagsObserved: false,
                    tags: [],
                    listIdField,
                    source: "EDIT_CONTACT_DOM",
                    observedAt: now,
                    validationStatus: "TAGS_PANEL_NOT_OPEN"
                };
            }

            // Extract tag chip texts strictly within verified Tags panel
            const chipEls = Array.from(tagsPanel.querySelectorAll(CHIP_SELECTOR));
            const rawTags = [];
            const seen = new Set();
            chipEls.forEach((el) => {
                // Skip container elements that hold multiple chips
                if (el.querySelector && el.querySelector(CHIP_SELECTOR)) return;
                // Extract primary text excluding mat-icon / button children text
                let txt = "";
                const clone = el.cloneNode ? el.cloneNode(true) : null;
                if (clone && clone.querySelectorAll) {
                    clone.querySelectorAll("mat-icon, button, .mat-chip-remove, [class*='remove'], [class*='delete']").forEach(ic => ic.remove());
                    txt = cleanTagText(clone.innerText || clone.textContent || "");
                } else {
                    txt = cleanTagText(el.innerText || el.textContent || "");
                }
                if (!txt || /^(tags|\+|cancel|close|save|edit)$/i.test(txt)) return;
                if (/^(dnc|fdnc|do not sms|mobile)$/i.test(txt)) return;
                const k = txt.toLowerCase();
                if (!seen.has(k)) {
                    seen.add(k);
                    rawTags.push(txt);
                }
            });

            return {
                dialer: "EAST-2",
                contactId,
                tagsObserved: true,
                tags: rawTags,
                listIdField,
                source: "CONTACT_TAGS_DOM",
                observedAt: now,
                validationStatus: rawTags.length > 0 ? "VERIFIED" : "VERIFIED_EMPTY"
            };
        }
        return null;
    },

    /**
     * Read-only DOM parser for CallTools /manager/goals (Goal Achievements).
     */
    readGoalAchievements(doc) {
        const targetDoc = doc || (typeof document !== "undefined" ? document : null);
        if (!targetDoc || !this.isAllowedHost()) return [];
        const rows = Array.from(targetDoc.querySelectorAll("tr.mat-row, tr.mat-mdc-row, mat-row, [role='row'].mat-row, table tr.mat-row, table tr.mat-mdc-row, tbody tr"));
        if (!rows.length) return [];
        const now = Date.now();
        const notDash = (el) => !(el && el.closest && el.closest("#ct-operations-dashboard, #ct-operations-dashboard-east2, [id^='ct-operations-dashboard']"));
        const readCol = (row, clsList, headerLabels) => {
            for (const cls of (clsList || [])) {
                const cell = row.querySelector("." + cls);
                if (cell) return String(cell.textContent || cell.innerText || "").replace(/\s+/g, " ").trim();
            }
            return (this.getByHeader && headerLabels) ? this.getByHeader(row, headerLabels, []) : "";
        };

        return rows.filter(notDash).map(row => {
            const contactId = readCol(row, ["cdk-column-contact", "mat-column-contact"], ["contact"]);
            const goalName = readCol(row, ["cdk-column-name", "mat-column-name"], ["name"]);
            const description = readCol(row, ["cdk-column-description", "mat-column-description"], ["description"]);
            const goalType = readCol(row, ["cdk-column-type", "mat-column-type"], ["type"]);
            const amount = readCol(row, ["cdk-column-amount", "mat-column-amount"], ["amount"]);
            const createdOnText = readCol(row, ["cdk-column-created_on", "mat-column-created_on"], ["created on"]);
            if (!contactId && !createdOnText) return null;
            return {
                contactId: contactId || null,
                goalName: goalName || "Goal",
                description: description || null,
                saleType: goalType || goalName || "Goal",
                amount: amount || null,
                createdOnText: createdOnText || null,
                observedAt: now,
                source: "GOAL_ACHIEVEMENTS_DOM"
            };
        }).filter(Boolean);
    },

    /**
     * Read-only DOM parser for CallTools /manager/opportunities.
     */
    readOpportunities(doc) {
        const targetDoc = doc || (typeof document !== "undefined" ? document : null);
        if (!targetDoc || !this.isAllowedHost()) return [];
        const rows = Array.from(targetDoc.querySelectorAll("tr.mat-row, tr.mat-mdc-row, mat-row, [role='row'].mat-row, table tr.mat-row, table tr.mat-mdc-row, tbody tr"));
        if (!rows.length) return [];
        const now = Date.now();
        const notDash = (el) => !(el && el.closest && el.closest("#ct-operations-dashboard, #ct-operations-dashboard-east2, [id^='ct-operations-dashboard']"));
        const readCol = (row, clsList, headerLabels) => {
            for (const cls of (clsList || [])) {
                const cell = row.querySelector("." + cls);
                if (cell) return String(cell.textContent || cell.innerText || "").replace(/\s+/g, " ").trim();
            }
            return (this.getByHeader && headerLabels) ? this.getByHeader(row, headerLabels, []) : "";
        };
        return rows.filter(notDash).map(row => {
            const contactId = readCol(row, ["cdk-column-contact", "mat-column-contact"], ["contact"]);
            const name = readCol(row, ["cdk-column-name", "mat-column-name"], ["name"]);
            const disposition = readCol(row, ["cdk-column-disposition", "mat-column-disposition"], ["disposition"]);
            const type = readCol(row, ["cdk-column-type", "mat-column-type"], ["type"]);
            const amount = readCol(row, ["cdk-column-amount", "mat-column-amount"], ["amount"]);
            const closeDate = readCol(row, ["cdk-column-close_date", "mat-column-close_date"], ["close date"]);
            const createdOnText = readCol(row, ["cdk-column-created_on", "mat-column-created_on"], ["created on"]);
            if (!contactId && !createdOnText && !name) return null;
            return {
                contactId: contactId || null,
                name: name || "Opportunity",
                disposition: disposition || null,
                saleType: type || disposition || "Opportunity",
                amount: amount || null,
                closeDate: closeDate || null,
                createdOnText: createdOnText || null,
                observedAt: now,
                source: "OPPORTUNITIES_DOM"
            };
        }).filter(Boolean);
    },

    /**
     * Read-only DOM + passive ng_bridge parser for CallTools /manager/live-phone-calls.
     * Prefers Angular __ngContext__ attributes stamped passively by ng_bridge.js (call_uuid, app_user, start, answered_on).
     */
    readLivePhoneCallsState(doc) {
        const targetDoc = doc || (typeof document !== "undefined" ? document : null);
        if (!targetDoc || !this.isAllowedHost()) return { calls: [], tableReady: false };
        const rootEl = targetDoc.documentElement;
        const readyAttr = rootEl && rootEl.getAttribute ? rootEl.getAttribute("data-ct-east2-live-calls-ready") : null;
        const indexAttr = rootEl && rootEl.getAttribute ? rootEl.getAttribute("data-ct-east2-live-calls-index") : null;
        const tablePresent = Boolean(targetDoc.querySelector("table"));
        const loading = Boolean(targetDoc.querySelector("mat-spinner, mat-progress-bar"));
        const tableReady = Boolean((readyAttr === "1" || tablePresent) && !loading);

        if (indexAttr) {
            try {
                const parsed = JSON.parse(indexAttr);
                if (Array.isArray(parsed)) {
                    const clean = parsed.filter(function (c) { return c && c.call_uuid; });
                    if (clean.length > 0 || readyAttr === "1") {
                        return { calls: clean, tableReady: true };
                    }
                }
            } catch (e) {}
        }

        const notDash = (el) => !(el && el.closest && el.closest("#ct-operations-dashboard, #ct-operations-dashboard-east2, [id^='ct-operations-dashboard']"));
        const rows = Array.from(targetDoc.querySelectorAll("tr.mat-row, tr.mat-mdc-row, mat-row, [role='row'].mat-row, table tr.mat-row, table tr.mat-mdc-row, tbody tr")).filter(notDash);
        const calls = [];
        const seen = new Set();

        rows.forEach(function (row) {
            if (!row || !row.getAttribute) return;
            const callUuid = row.getAttribute("data-ct-east2-call-uuid");
            const appUser = row.getAttribute("data-ct-east2-app-user");
            const start = row.getAttribute("data-ct-east2-start");
            const answeredOn = row.getAttribute("data-ct-east2-answered-on");
            if (callUuid && !seen.has(callUuid)) {
                seen.add(callUuid);
                calls.push({
                    call_uuid: callUuid,
                    app_user: appUser || null,
                    start: start || null,
                    answered_on: answeredOn || null
                });
            }
        });

        return { calls: calls, tableReady: tableReady };
    },

    readLivePhoneCalls(doc) {
        return this.readLivePhoneCallsState(doc).calls;
    }
};

if (typeof module !== "undefined" && module.exports) {
    module.exports = window.CTParser;
}
