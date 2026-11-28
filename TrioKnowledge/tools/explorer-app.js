(() => {
    let settingsReport = null, uploadGeneration = 0, nightscout = null, csrf = '', history = [];
    let questionId = null, importId = null;
    const connected = typeof location !== 'undefined' && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(location.origin);
    const requestId = () => crypto.randomUUID();
    function resetConversation() {
        const id = questionId;
        questionId = null;
        if (id) post('/api/cancel', {request_id:id}).catch(() => {});
        $('cancel-question').hidden=true;
        $('ask-button').disabled=false;
        history = [];
        $('answer').innerHTML = '';
    }
    async function post(path, body) {
        if (!csrf) throw Error('Open connected mode first.');
        const response = await fetch(path, {method:'POST', headers:{'Content-Type':'application/json','X-Trio-CSRF':csrf}, body:JSON.stringify(body)});
        const result = await response.json();
        if (!response.ok) throw Error(result.error || 'The local app could not complete the request.');
        return result;
    }
    if (connected) fetch('/api/providers').then(r=>r.json()).then(result=>{
        csrf=result.csrf;
        $('connection-help').hidden=true;
        $('connection-status').textContent='Connected on this Mac. Choose an account to ask about your settings.';
        const accounts = result.providers.filter(p=>p.mode==='account'&&p.available);
        $('provider-status').textContent=accounts.length ? 'Connected accounts: '+accounts.map(p=>p.id==='chatgpt'?'ChatGPT':'Claude').join(', ')+'. Grok opens its website.' : 'Reference search and Grok web handoff are available.';
        for (const option of $('provider').options) {
            const account = result.providers.find(p=>p.id===option.value);
            if (account) {option.disabled=!account.available;option.title=account.message;}
        }
    }).catch(()=>{$('connection-status').textContent='Connected services unavailable. The configuration review still works.';});
    $('provider').onchange=()=>{
        resetConversation();
        const provider=$('provider').value;
        $('provider-status').textContent=provider==='reference'?'Reference search stays on this Mac.':provider==='grok'?'Preview the prepared context, then paste it into your signed-in Grok chat.':'Asking sends the export context, selected document excerpts and this conversation to the chosen provider. Nightscout context is optional.';
    };
    const display = value => esc(typeof value === 'object' ? JSON.stringify(value) : String(value));
    const evidenceLink = ref => typeof ref === 'string'
        ? `<button type="button" data-fact="${esc(ref)}">${esc(ref)} · source explanation</button>`
        : `<a href="../${esc(ref.local_path || ref.path)}">${esc(ref.path)}:${ref.line}</a>`;
    function bindFacts(container) {
        for (const button of container.querySelectorAll('[data-fact]')) button.onclick = () => {
            select(button.dataset.fact);
            $('heading').scrollIntoView({behavior:'smooth',block:'start'});
        };
    }
    function renderReport(report) {
        const ordered = [...report.findings].sort((a,b) => ['error','review','incomplete','behavior'].indexOf(a.level)-['error','review','incomplete','behavior'].indexOf(b.level));
        let content = `<p><strong>${report.checked_settings.length} settings checked</strong> · ${report.coverage.total_rows} rows retained · ${report.errors} invalid values · ${report.coverage.context_only} context-only rows</p>`;
        for(const section of report.sections) content+=`<article><h3>${esc(section.title)}</h3><p>${esc(section.summary)}</p>${section.evidence.map(ref=>`<a href="${esc(ref.url)}">Source guide</a>`).join(' · ')}</article>`;
        if(report.inactive_settings.length) content+='<details open><summary>Inactive or overridden controls</summary><ul>'+report.inactive_settings.map(f=>`<li><strong>${esc(f.name)}</strong> (${display(f.stored)}): ${esc(f.reason)}</li>`).join('')+'</ul></details>';
        if(report.derived.baseline_caps.length) content+=`<details><summary>Baseline limits by basal schedule</summary><p>${esc(report.derived.cap_scope)}</p><table><thead><tr><th>Start</th><th>Basal U/hr</th><th>SMB cap U</th><th>UAM cap U</th><th>Temp basal cap U/hr</th></tr></thead><tbody>${report.derived.baseline_caps.map(row=>'<tr>'+Object.values(row).map(value=>`<td>${value===null?'Unknown':display(value)}</td>`).join('')+'</tr>').join('')}</tbody></table></details>`;
        if(ordered.length) content+='<details open><summary>Configuration findings and missing inputs</summary>'+ordered.map(f=>`<div class="finding ${esc(f.level)}"><strong>${esc(f.title||f.level)}</strong><p>${esc(f.message)}</p><div class="toolbar">${f.evidence.map(evidenceLink).join(' ')}</div></div>`).join('')+'</details>';
        for(const [kind, rows] of Object.entries(report.schedules)) if(rows.length) content+=`<details><summary>${esc(kind)} schedule (${rows.length})</summary><ul>${rows.map(point=>`<li>${esc(point.start)} · ${display(report.rows.find(row=>row.id===point.row_id)?.value)} ${esc(point.unit)}${point.valid?'':' · invalid'}</li>`).join('')}</ul></details>`;
        content+=`<details><summary>Full export inventory (${report.rows.length})</summary><table><thead><tr><th>Export row</th><th>Value</th><th>Review</th></tr></thead><tbody>${report.rows.map(r=>`<tr><td>${esc([r.id,r.category,r.subcategory,r.name].filter(Boolean).join(' · '))}</td><td>${display(r.value)} ${esc(r.unit)}</td><td>${esc(r.assessment)}</td></tr>`).join('')}</tbody></table></details>`;
        content += '<details><summary>Stored and effective values</summary><table><thead><tr><th>Setting</th><th>Stored</th><th>Effective known value</th></tr></thead><tbody>';
        for (const name of new Set([...Object.keys(report.provided_valid_values),...Object.keys(report.effective_known_values)])) {
            const entry = catalog.find(f=>f.name===name);
            content += `<tr><td><button type="button" data-setting="${esc(entry?.id || '')}">${esc(name)}</button></td><td>${Object.hasOwn(report.provided_valid_values,name)?display(report.provided_valid_values[name]):'Not supplied'}</td><td>${Object.hasOwn(report.effective_known_values,name)?display(report.effective_known_values[name]):'Unknown'}</td></tr>`;
        }
        content += '</tbody></table></details>';
        if (report.unassessed.length) content += `<details open><summary>Unassessed rows (${report.unassessed.length})</summary><ul>${report.unassessed.map(r=>`<li>${esc(r.name)}: ${esc(r.reason)}</li>`).join('')}</ul></details>`;
        if (report.input_notes.length || Object.keys(report.metadata).length) content += `<details><summary>Export metadata and parsing notes</summary><pre>${esc(JSON.stringify({metadata:report.metadata,notes:report.input_notes},null,2))}</pre></details>`;
        $('settings-results').innerHTML = content;
        bindFacts($('settings-results'));
        for (const button of $('settings-results').querySelectorAll('[data-setting]')) button.onclick = () => {
            if (byId.has(button.dataset.setting)) { select(button.dataset.setting); $('heading').scrollIntoView({behavior:'smooth',block:'start'}); }
        };
    }
    $('settings-file').onchange = async () => {
        const generation = ++uploadGeneration, file = $('settings-file').files[0];
        settingsReport = null;
        $('settings-results').innerHTML = '';
        $('settings-error').textContent = '';
        resetConversation();
        $('clear-settings').hidden = !file;
        $('download-report').hidden = true;
        $('download-markdown').hidden = true;
        if (!file) { $('upload-status').textContent='No file selected.'; return; }
        $('upload-status').textContent='Reading '+file.name+' locally…';
        try {
            if (!/\.(csv|json)$/i.test(file.name)) throw Error('Choose a .csv or .json settings export.');
            const text = await file.text();
            if (generation !== uploadGeneration) return;
            const report = TrioConfiguration.review(text,file.name,catalog,exportFields,data.release);
            settingsReport = report;
            $('upload-status').textContent=file.name+' evaluated in this tab. New questions can use the supplied settings.';
            $('download-report').hidden=false;
            $('download-markdown').hidden=false;
            renderReport(report);
        } catch (error) {
            if (generation !== uploadGeneration) return;
            $('upload-status').textContent='The file could not be evaluated.';
            $('settings-error').textContent=error.message;
        }
    };
    $('clear-settings').onclick = () => {
        uploadGeneration++;
        settingsReport=null;
        $('settings-file').value='';
        $('settings-results').innerHTML='';
        $('settings-error').textContent='';
        resetConversation();
        $('upload-status').textContent='Settings cleared from this tab.';
        $('clear-settings').hidden=true;
        $('download-report').hidden=true;
        $('download-markdown').hidden=true;
    };
    $('download-report').onclick = () => {
        if (!settingsReport) return;
        const url = URL.createObjectURL(new Blob([JSON.stringify(settingsReport,null,2)],{type:'application/json'}));
        const link=document.createElement('a');
        link.href=url;link.download='Trio-settings-evaluation.json';link.click();
        setTimeout(()=>URL.revokeObjectURL(url),1000);
    };
    $('download-markdown').onclick=()=>{
        if(!settingsReport)return;
        const report=settingsReport;
        const body=['# Trio configuration review','',...report.sections.flatMap(s=>['## '+s.title,s.summary,...s.evidence.map(e=>e.path),'']),'## Configuration findings',...report.findings.map(f=>'- '+(f.title?f.title+' — ':'')+f.message),'','## Inactive controls',...report.inactive_settings.map(f=>'- '+f.name+' — '+f.reason),'','## Export inventory',...report.rows.map(r=>'- '+[r.id,r.category,r.subcategory,r.name,JSON.stringify(r.value),r.unit,r.assessment].filter(Boolean).join(' · '))].join('\n');
        const url=URL.createObjectURL(new Blob([body],{type:'text/markdown'}));
        const link=document.createElement('a');link.href=url;link.download='Trio-configuration-review.md';link.click();
        setTimeout(()=>URL.revokeObjectURL(url),1000);
    };
    $('cancel-question').onclick=()=>{
        if(!questionId)return;
        resetConversation();
        $('answer').textContent='Question cancelled.';
    };
    $('review-question').onclick=()=>{
        $('question').value='Review my configuration. Explain the main interactions, inactive or overridden controls, relevant therapy schedules and limits, and what I should verify in the export or history.';
        $('ask-form').onsubmit({preventDefault(){}});
    };
    $('ask-form').onsubmit = async event => {
        event.preventDefault();
        const question=$('question').value.trim();
        if (!question) { $('answer').textContent='Enter a question first.'; return; }
        const provider=$('provider').value || 'reference';
        if (provider!=='reference') {
            if (!settingsReport) {$('answer').textContent='Load a settings export before asking about your configuration.'; return;}
            if (!csrf) {$('answer').textContent='Open connected mode to use this provider.'; return;}
            if (questionId) return;
            const id=requestId();questionId=id;
            $('ask-button').disabled=true;$('cancel-question').hidden=false;
            $('answer').textContent='Preparing an answer using the current docs and your configuration…';
            try {
                const includeHistory=nightscout&&$('use-nightscout-context').checked;
                const context=includeHistory?{summary:nightscout.summary,warnings:nightscout.warnings,read_only_verified:true}:null;
                const result=await post(provider==='grok'?'/api/handoff':'/api/answer',{request_id:id,provider,question,report:settingsReport,history,nightscout:context});
                if(questionId!==id)return;
                if(provider==='grok') {
                    $('answer').innerHTML='<h3>Grok web handoff</h3><p>Review this context, then copy it into your signed-in Grok chat.</p><textarea id="handoff-context" rows="12" readonly></textarea><div class="toolbar"><button type="button" id="copy-handoff">Copy context</button><a href="https://grok.com/" target="_blank" rel="noopener noreferrer">Open Grok</a></div><p id="handoff-status" role="status"></p>';
                    $('handoff-context').value=result.prompt;
                    $('copy-handoff').onclick=async()=>{
                        try {await navigator.clipboard.writeText(result.prompt);$('handoff-status').textContent='Context copied.';}
                        catch {$('handoff-context').select();$('handoff-status').textContent='Use Copy on the selected context.';}
                    };
                } else {
                    const response=result.response;
                    history.push({role:'user',content:question},{role:'assistant',content:response.answer});history=history.slice(-8);
                    const sources=result.sources.filter(s=>response.cited_source_ids.includes(s.id));
                    const citedRows=settingsReport.rows.filter(r=>response.cited_setting_ids.includes(r.id));
                    $('answer').innerHTML=`<article><h3>${provider==='chatgpt'?'ChatGPT':'Claude'} answer</h3><p>${esc(response.answer)}</p>${response.limits.length?'<ul>'+response.limits.map(x=>`<li>${esc(x)}</li>`).join('')+'</ul>':''}<h4>Settings cited</h4><ul>${citedRows.map(r=>`<li>${esc(r.id)} · ${esc(r.name)} · ${display(r.value)} ${esc(r.unit)}</li>`).join('')}</ul><h4>Current sources</h4><ul>${sources.map(s=>`<li><a href="${esc(s.url)}">${esc(s.id)} · ${esc(s.title)}</a> · <a href="../${esc(s.path)}">source text</a></li>`).join('')}</ul><div class="toolbar">${response.follow_up_questions.map(q=>`<button type="button" data-follow-up="${esc(q)}">${esc(q)}</button>`).join('')}</div></article>`;
                    for(const button of $('answer').querySelectorAll('[data-follow-up]')) button.onclick=()=>{$('question').value=button.dataset.followUp;$('question').focus();};
                }
            } catch(error) {
                if(questionId===id) $('answer').textContent=error.message;
            } finally {
                if(questionId===id){questionId=null;$('ask-button').disabled=false;$('cancel-question').hidden=true;}
            }
            return;
        }
        const result=TrioBrowserKB.ask(question,facts,corpus,settingsReport);
        let content=`<p class="note">${esc(result.note)}</p>`;
        if (result.configuration.length) {
            content+='<article><h3>From your supplied settings</h3>';
            for (const field of result.configuration) content+=`<p><strong>${esc(field.name)}</strong>: stored ${display(field.stored)}; effective known value ${display(field.effective)}.</p>`;
            content+='<p class="note">Other state, including schedules, active overrides and glucose history, may be absent.</p></article>';
        }
        for (const fact of result.answers) content+=`<article><h3>${esc(fact.title)}</h3><p>${esc(fact.answer)}</p><div class="toolbar"><button type="button" data-fact="${esc(fact.id)}">Explore ${esc(fact.id)} in graph</button></div>${fact.evidence.map(ref=>`<p class="answer-source">${evidenceLink(ref)} · <a href="${esc(ref.url)}">source reference</a></p>`).join('')}</article>`;
        if (result.evidence.length) content+='<details><summary>Retrieved source passages ('+result.evidence.length+')</summary>'+result.evidence.map(hit=>`<article><strong>${esc(hit.title)}</strong> · ${esc(hit.kind)}<p class="answer-source"><a href="../${esc(hit.path)}">${esc(hit.path)}:${hit.start_line}–${hit.end_line}</a> · <a href="${esc(hit.url)}">source</a></p><pre>${esc(hit.text)}</pre></article>`).join('')+'</details>';
        if (!result.answers.length && !result.evidence.length) content+='<p>No matching evidence was found. Try naming the setting or feature.</p>';
        $('answer').innerHTML=content;
        bindFacts($('answer'));
    };

    const localDateTime=date=>new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);
    const now=new Date();
    $('nightscout-end').value=localDateTime(now);
    $('nightscout-start').value=localDateTime(new Date(now.getTime()-3*86400000));
    $('nightscout-disconnect').onclick=()=>{
        const id=importId;importId=null;
        if(id)post('/api/cancel',{request_id:id}).catch(()=>{});
        nightscout=null;resetConversation();
        $('nightscout-token').value='';$('nightscout-results').innerHTML='';$('nightscout-error').textContent='';
        $('nightscout-status').textContent='Nightscout history cleared.';
        $('nightscout-disconnect').hidden=true;$('nightscout-connect').disabled=false;
    };
    $('nightscout-form').onsubmit=async event=>{
        event.preventDefault();
        $('nightscout-error').textContent='';
        if(!csrf){$('nightscout-error').textContent='Open connected mode to fetch Nightscout history.';return;}
        if(importId)return;
        const id=requestId();importId=id;
        nightscout=null;resetConversation();
        $('nightscout-results').innerHTML='';
        $('nightscout-status').textContent='Checking read-only permissions and fetching the selected history…';
        $('nightscout-connect').disabled=true;$('nightscout-disconnect').hidden=false;
        const token=$('nightscout-token').value.trim();$('nightscout-token').value='';
        try{
            const result=await post('/api/nightscout',{request_id:id,url:$('nightscout-url').value,token,start:new Date($('nightscout-start').value).toISOString(),end:new Date($('nightscout-end').value).toISOString()});
            if(importId!==id)return;
            nightscout=result;const s=result.summary;
            $('nightscout-status').textContent='Read-only permissions verified. History is loaded in this tab.';
            $('nightscout-results').innerHTML=`<p><strong>${esc(s.glucose_samples)} glucose samples · ${esc(s.coverage_percent)}% date-range coverage</strong></p><p>${esc(new Date(s.start_utc).toLocaleString())} through ${esc(new Date(s.end_utc).toLocaleString())}</p><ul><li>Mean glucose: ${esc(s.time_weighted_mean_mgdl??'Unavailable')} mg/dL</li><li>70–180 mg/dL: ${s.reference_bands_mgdl['70_to_180_percent']===null?'Unavailable':esc(s.reference_bands_mgdl['70_to_180_percent'])+'% of covered time'}</li><li>${esc(s.treatment_records)} treatments · ${esc(s.device_status_records)} status records · ${esc(result.data.profile.length)} profiles</li></ul><p><label><input id="use-nightscout-context" type="checkbox"> Include the Nightscout summary in questions sent to the chosen provider</label></p><details><summary>Coverage, collection receipts and limits</summary><ul>${[...result.warnings,...s.limits].map(x=>`<li>${esc(x)}</li>`).join('')}</ul><pre>${esc(JSON.stringify(result.requests,null,2))}</pre></details>`;
            $('use-nightscout-context').onchange=resetConversation;
        } catch(error){
            if(importId===id){$('nightscout-status').textContent='Import did not complete.';$('nightscout-error').textContent=error.message;}
        } finally {
            if(importId===id){importId=null;$('nightscout-connect').disabled=false;}
        }
    };
})();
