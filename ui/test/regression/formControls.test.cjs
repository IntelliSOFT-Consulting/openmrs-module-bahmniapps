const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const _ = require('lodash');

function loadDirective({ translations = Promise.resolve({ data: [{ translated: true }] }) } = {}) {
    const source = fs.readFileSync(path.join(__dirname,
        '../../app/common/concept-set/directives/formControls.js'), 'utf8');
    const resource = {
        uuid: '99da6f67-d667-4ef2-b598-a91090a867c4',
        events: { onFormInit: 'function (form) { form.initialized = true; }' },
        controls: [{ id: '17', controls: [
            { id: '159', events: { onValueChange: 'function (form) { form.changed = true; }' } },
            { id: '412', properties: { mandatory: true } },
            { id: '410', properties: { mandatory: true } }
        ] }]
    };
    const mounts = [];
    const timers = [];
    const pending = [];
    let directive;
    let requests = 0;
    vm.runInNewContext(source, {
        _,
        angular: {
            module: () => ({ directive: (_, definition) => { directive = definition.at(-1); } }),
            element: () => ({ one() {} })
        },
        document: {
            getElementById: () => ({}),
            querySelectorAll: () => []
        },
        renderWithControls: (...args) => {
            mounts.push(args);
            return {};
        }
    });
    const controller = directive({
        getFormDetail() {
            requests++;
            return Promise.resolve({ data: { resources: [{ value: JSON.stringify(resource) }] } });
        },
        getFormTranslations: () => translations
    }, { forPromise: promise => pending.push(promise) }, callback => timers.push(callback), {
        use: () => 'en'
    }).controller;

    function open(formUuid = resource.uuid) {
        const watchers = {};
        const scope = {
            form: { formUuid, formVersion: '1', formName: 'Test form', collapseInnerSections: { value: false } },
            validateForm: true,
            $watch: (name, callback) => { watchers[name] = callback; },
            $on() {}
        };
        controller(scope);
        return {
            collapse: (next, previous) => {
                scope.form.collapseInnerSections.value = next;
                watchers['form.collapseInnerSections.value'](next, previous);
            }
        };
    }
    return { resource, mounts, timers, pending, open, requests: () => requests };
}

test('Nil skips both duration requirements on initialization and on change', async () => {
    const { mounts, open, pending } = loadDirective();
    open();
    await Promise.all(pending);
    const details = mounts[0][0];
    let chiefComplaint = 'Nil';
    const fields = new Map([[412, { value: 3 }], [410, { value: 'Days' }]]);
    const form = {
        getById(id) {
            return id === 159 ? { getValue: () => chiefComplaint } : {
                setHidden: hidden => { fields.get(id).hidden = hidden; }
            };
        }
    };
    const run = script => vm.runInNewContext('(' + script + ')(form)', { form });
    run(details.events.onFormInit);
    assert.equal(form.initialized, true);
    assert.deepEqual([...fields.values()], [{ value: 3, hidden: true }, { value: 'Days', hidden: true }]);

    const [complaint, ...duration] = details.controls[0].controls;
    for (chiefComplaint of ['Other', 'Routine eye check-up', undefined, 'Nil']) {
        run(complaint.events.onValueChange);
        assert.equal(form.changed, true);
        for (const field of fields.values()) {
            assert.equal(field.hidden, chiefComplaint === 'Nil');
        }
    }
    assert.ok(duration.every(field => field.properties.mandatory));
});

test('cold load, cached reopen and collapse each schedule one post-render pass', async () => {
    const { mounts, open, pending, requests, timers } = loadDirective();
    const initial = open();
    initial.collapse(false, false);
    await Promise.all(pending);
    assert.equal(mounts.length, 1);
    assert.equal(timers.length, 1);
    assert.equal(mounts[0][7].translated, true);

    const cached = open();
    cached.collapse(false, false);
    timers.pop()();
    assert.equal(requests(), 1);
    assert.equal(mounts.length, 2);
    assert.equal(timers.length, 2);

    cached.collapse(true, false);
    assert.equal(mounts.length, 3);
    assert.equal(mounts[2][3], true);
    assert.equal(timers.length, 3);
});

test('missing optional translations still allow the form to load', async () => {
    const { mounts, open, pending } = loadDirective({ translations: Promise.reject({ status: 404 }) });
    open();
    await Promise.all(pending);
    assert.equal(mounts.length, 1);
    assert.equal(Object.keys(mounts[0][7]).length, 0);
});

test('other forms retain their original event handlers', async () => {
    const { resource, mounts, open, pending } = loadDirective();
    resource.uuid = 'another-form';
    open();
    await Promise.all(pending);
    const details = mounts[0][0];
    assert.equal(details.events.onFormInit, resource.events.onFormInit);
    assert.equal(details.controls[0].controls[0].events.onValueChange,
        resource.controls[0].controls[0].events.onValueChange);
});
