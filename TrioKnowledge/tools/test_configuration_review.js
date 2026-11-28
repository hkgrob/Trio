const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const config = require('./configuration-review.js');
const root = path.resolve(__dirname, '..');
const load = name => JSON.parse(fs.readFileSync(path.join(root, 'knowledge', name)));
const csv = [
    'Setting Category,Subcategory,Setting Name,Value,Unit',
    'Metadata,,Dosing Mode,Open Loop,',
    'Therapy,Basal Rates,Basal Rate (12:00 AM),0.5,U/hr',
    'Therapy,Basal Rates,Basal Rate (12:00 PM),1,U/hr',
    'Therapy,Carb Ratios,Carb Ratio (00:00),10,g/U',
    'Therapy,Insulin Sensitivities,ISF (00:00),2,mmol/L',
    'Therapy,Glucose Targets,Target (00:00),5.5,mmol/L',
    'Therapy,Units and Limits,Maximum Basal Rate,3,U/hr',
    'Algorithm,Additionals,Max Daily Safety Multiplier,200,%',
    'Algorithm,Additionals,Current Basal Safety Multiplier,300,%',
    'Algorithm,SMB,Max SMB Basal Minutes,30,minutes',
    'Algorithm,SMB,Enable SMB Always,Enabled,',
    'Features,Treatments,Recommended Bolus Percentage,80,%',
    'Features,Treatments,Enable Reduced Bolus Option,Enabled,',
    'Features,Treatments,Reduced Bolus Percentage,75,%',
    'Override Presets,Exercise,SMB,Disabled,',
    'Services,Nightscout,Token,synthetic-token-never-return,',
    'Devices,,Pump Type,Synthetic pump,'
].join('\n');
const catalog = load('settings-catalog.json'), fields = load('export-fields.json');
const review = (contents, name) => config.review(contents, name, catalog, fields, 'fixture');
const result = review(csv, 'fixture.csv');
assert.equal(result.rows.length, 17);
assert.equal(result.derived.programmed_daily_basal, 18);
assert.equal(result.derived.baseline_caps[0].nominal_temp_basal_limit, 1.5);
assert.equal(result.derived.baseline_caps[1].nominal_temp_basal_limit, 2);
assert.equal(result.derived.baseline_caps[1].nominal_smb_cap, 0.5);
assert.equal(result.derived.reduced_bolus_combined_percent, 60);
assert.equal(result.schedules.isf[0].value, 36);
assert.equal(result.schedules.target[0].value, 99);
assert.equal(result.presets.length, 1);
assert.match(result.sections.find(s=>s.id==='automation').summary, /does not enact/);
assert.ok(result.inactive_settings.some(s=>s.name==='enableSMBAlways'));
assert.ok(result.rows.some(r=>r.name==='Pump Type'&&r.value==='Synthetic pump'));
assert.doesNotMatch(JSON.stringify(result),/synthetic-token-never-return/);
const incomplete = review(JSON.stringify({basalProfile:[{start:'06:00',rate:1}],max_iob:1,maxIOB:2}), 'fixture.json');
assert.equal(incomplete.derived.programmed_daily_basal, null);
assert.equal(incomplete.provided_valid_values.maxIOB, undefined);
assert.ok(incomplete.findings.some(f=>f.code==='duplicate-setting'));
assert.equal(review('{"basalProfile":[null]}','fixture.json').errors,1);
for (const relative of Object.values(config.references))
    assert.ok(fs.existsSync(path.join(root,'updated-docs/source/docs',relative)),relative);
console.log('Full configuration checks passed for schedules, bounds, inactive controls, presets, redaction and current document links.');
