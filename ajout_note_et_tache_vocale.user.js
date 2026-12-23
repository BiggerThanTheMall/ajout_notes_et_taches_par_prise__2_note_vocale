// ==UserScript==
// @name         Modulr - Assistant Vocal Ajout de Notes et Taches
// @version      9.8.5
// @description  Lu'itilisateur peut ajouter des note et taches modulr en dictant oralement 
// @match        https://courtage.modulr.fr/*
// @grant        GM_xmlhttpRequest
// @grant        GM_setValue
// @grant        GM_getValue
// @connect      generativelanguage.googleapis.com
// @updateURL    https://raw.githubusercontent.com/BiggerThanTheMall/ajout_notes_et_taches_par_prise__2_note_vocale/main/ajout_note_et_tache_vocale.user.js
// @downloadURL  https://raw.githubusercontent.com/BiggerThanTheMall/ajout_notes_et_taches_par_prise__2_note_vocale/main/ajout_note_et_tache_vocale.user.js
// ==/UserScript==

(function() {
    'use strict';

    const GEMINI_MODELS = [
        'gemini-3.5-flash',
        'gemini-3.5-flash-lite',
    ];

    // Contact previews and related cards can repeat the primary card's IDs.
    function ltoaClientCard(doc) {
        const cards = [...doc.querySelectorAll('.vcard')].filter(n =>
            !n.closest('#clients_users_and_contacts,#related_clients,.client_association_sub_tab,span.hidden,.icons_cell'));
        const main = cards.filter(n => n.closest('.entity_info_block_0'));
        return (main.length ? main : cards).length === 1 ? (main[0] || cards[0]) : null;
    }

    function getClientContext() {
        const name = ltoaClientCard(document)?.querySelector('.vcard_name,.vcard_company_name')?.innerText || "";
        return name ? `CLIENT : ${name}` : "";
    }

    async function callGemini(text, modelIndex = 0) {
        let apiKey = GM_getValue('gemini_api_key', '');
        if (!apiKey) { alert("Configurez la clé Gemini dans les réglages."); return ""; }

        const model = GEMINI_MODELS[modelIndex];
        if (!model) throw new Error("Aucun modèle n'a répondu.");

        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

        // Prompt strict pour éviter le bavardage et imposer ta structure
        const promptTxt = `Tu es un assistant expert en courtage.
        ${getClientContext()}

        MISSION : Reformule cette dictée vocale.
        RÈGLES STRICTES :
        1. NE DIS RIEN AVANT LE TEXTE (pas de "Voici le texte", pas de titre).
        2. Écris d'abord le compte-rendu de l'échange de manière fluide et professionnelle.
        3. Saute deux lignes.
        4. Ajoute ensuite exactement ces rubriques en MAJUSCULES :
           SITUATION ACTUELLE :
           ACTIONS MENÉES :
           PROCHAINES ÉTAPES :

        DICTÉE À TRAITER : "${text}"`;

        return new Promise((resolve, reject) => {
            GM_xmlhttpRequest({
                method: 'POST',
                url: url,
                headers: { 'Content-Type': 'application/json' },
                data: JSON.stringify({
                    contents: [{ parts: [{ text: promptTxt }] }],
                    generationConfig: { temperature: 0.1 } // Basse température pour éviter les phrases inutiles
                }),
                timeout: 8000,
                onload: async function(response) {
                    try {
                        const data = JSON.parse(response.responseText);
                        if (data.error) {
                            if (modelIndex < GEMINI_MODELS.length - 1) resolve(await callGemini(text, modelIndex + 1));
                            else reject(new Error(data.error.message));
                        } else if (data.candidates?.[0]?.content?.parts?.[0]?.text) {
                            let result = data.candidates[0].content.parts[0].text;
                            // Nettoyage final pour virer les éventuels résidus de Markdown (étoiles, dièses)
                            resolve(result.replace(/[\*\#]/g, '').trim());
                        } else { reject(new Error("Réponse vide.")); }
                    } catch (e) { reject(e); }
                },
                onerror: () => reject(new Error("Erreur réseau.")),
                ontimeout: () => {
                    if (modelIndex < GEMINI_MODELS.length - 1) resolve(callGemini(text, modelIndex + 1));
                    else reject(new Error("Timeout."));
                }
            });
        });
    }

    const controls = new Map();
    let active = null;
    const visible = el => el.isConnected && !el.disabled && !el.readOnly &&
        !el.closest('[hidden],.hidden,[aria-hidden="true"]') &&
        el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';

    function mount(target) {
        const wrapper = document.createElement('div');
        wrapper.className = 'ltoa-voice';
        wrapper.dataset.field = target.id;
        wrapper.style.cssText = 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:0 0 8px;max-width:100%;font-family:inherit';
        const control = (label,icon) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'ui_button';
            const glyph = document.createElement('span');
            glyph.className = 'fa fa-'+icon;
            glyph.setAttribute('aria-hidden','true');
            b.append(glyph,label);
            wrapper.append(b);
            return b;
        };
        const start = control('Dictée','microphone');
        const stop = control('Arrêter','stop');
        const clean = control('Reformuler','wand-magic-sparkles');
        const settings = control('','gear');
        settings.title = 'Configurer la clé Gemini';
        settings.setAttribute('aria-label',settings.title);
        const info = document.createElement('span');
        info.setAttribute('role','status');
        info.style.cssText='font-size:12px;overflow-wrap:anywhere;color:var(--mdr-color-text-muted,#56616e);flex:1 1 100px';
        wrapper.append(info);
        target.before(wrapper);
        const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
        let version = 0, speech = null, pending = false;
        function state() {
            start.style.display = speech ? 'none' : '';
            stop.style.display = speech ? '' : 'none';
            clean.disabled = !!speech || pending;
            start.disabled = !Speech || pending;
        }
        state();
        if (!Speech) start.title = 'Dictée indisponible sur ce navigateur';
        function cancel() {
            version++;
            const old = speech;
            speech = null;
            pending = false;
            if (active === cancel) active = null;
            if (old) { try { old.abort(); } catch {} }
            info.textContent = '';
            state();
        }
        const write = value => {
            target.value = value;
            target.dispatchEvent(new Event('input',{bubbles:true}));
        };
        settings.onclick = () => {
            const k = prompt("Clé API Gemini", GM_getValue('gemini_api_key', ''));
            if (k?.trim()) GM_setValue('gemini_api_key',k.trim());
        };
        start.onclick = () => {
            if (!Speech || !visible(target) || speech || pending) return;
            active?.();
            active = cancel;
            const token = ++version;
            try {
                const session = speech = new Speech();
                session.lang = 'fr-FR';
                session.continuous = session.interimResults = true;
                session.onresult = e => {
                    if (token !== version || session !== speech || !visible(target)) return;
                    let interim = '';
                    for (let i=e.resultIndex;i<e.results.length;i++) {
                        const text = e.results[i][0].transcript.trim();
                        if (text && e.results[i].isFinal) write(target.value+(target.value?' ':'')+text);
                        else interim += text;
                    }
                    info.textContent = interim || 'Écoute en cours';
                };
                session.onend = () => { if (session === speech) cancel(); };
                session.onerror = () => {
                    if (session !== speech) return;
                    cancel();
                    info.textContent='Dictée interrompue. Vérifiez le microphone.';
                };
                session.start();
                state();
                info.textContent = 'Écoute en cours';
            } catch {
                cancel();
                info.textContent='Microphone indisponible';
            }
        };
        stop.onclick = () => { try { speech?.stop(); } catch { cancel(); } };
        clean.onclick = async () => {
            const before = target.value;
            if (!visible(target) || !before.trim() || pending || speech) return;
            active?.();
            active = cancel;
            const token = ++version;
            pending = true;
            state();
            info.textContent = 'Reformulation en cours…';
            try {
                const result = await callGemini(before);
                if (token !== version || !visible(target)) return;
                if (target.value !== before || !result?.trim()) {
                    info.textContent = 'Texte initial conservé';
                    return;
                }
                write(result);
                info.textContent = 'Texte reformulé';
            } catch {
                if (token === version) info.textContent='Échec de la reformulation. Texte conservé.';
            } finally {
                if (token === version) {
                    pending = false;
                    active = null;
                    state();
                }
            }
        };
        controls.set(target,{wrapper,cancel});
    }
    function sync() {
        for (const [target,{wrapper,cancel}] of controls) {
            if (!target.isConnected || !wrapper.isConnected || target.parentElement !== wrapper.parentElement || !visible(target)) {
                cancel();
                wrapper.remove();
                controls.delete(target);
            }
        }
        for (const target of document.querySelectorAll('textarea#note_description[name="task[notes]"],textarea#task_note')) {
            if (visible(target) && !controls.has(target)) mount(target);
        }
    }
    let timer;
    function request() {
        clearTimeout(timer);
        timer = setTimeout(sync,40);
    }
    document.addEventListener('change',e=>{
        if (e.target?.id?.startsWith('choice_task_mode_')) { active?.(); request(); }
    },true);
    new MutationObserver(request).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['class','style','hidden','aria-hidden','disabled','readonly']});
    sync();
})();
