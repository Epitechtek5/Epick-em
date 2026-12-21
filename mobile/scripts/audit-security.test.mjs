import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import {
  formatAuditSummary,
  inspectAudit,
  runAudits,
} from './audit-security.mjs';

const require = createRequire(import.meta.url);
const merge = require('deepmerge');

function fixture(file = 'audit-full.json') {
  return JSON.parse(
    readFileSync(new URL(`./__fixtures__/${file}`, import.meta.url), 'utf8'),
  );
}
const result = (report) => ({ status: 1, stdout: JSON.stringify(report) });

test('patched deepmerge rejects prototype-poisoning keys', () => {
  const malicious = JSON.parse('{"session":{"__proto__":{"isAdmin":true}}}');
  const merged = merge({ session: null }, malicious);

  assert.equal(Object.getPrototypeOf(merged.session), Object.prototype);
  assert.equal(merged.session.isAdmin, undefined);
  assert.equal(Object.hasOwn(merged.session, '__proto__'), false);
});

test('accepts only the known advisories, including propagated dependencies in both trees', () => {
  for (const file of ['audit-full.json', 'audit-production.json']) {
    const findings = inspectAudit(result(fixture(file)));
    assert.equal(findings.accepted.length, 2);
    assert.deepEqual(findings.unexpected, []);
  }
});

for (const severity of ['low', 'moderate', 'high', 'critical']) {
  test(`rejects a new ${severity} advisory on an allowed package`, () => {
    const report = fixture();
    report.vulnerabilities.braces.via.push({
      ...report.vulnerabilities.braces.via[0],
      severity,
      url: 'https://github.com/advisories/GHSA-xxxx-yyyy-zzzz',
    });
    assert.equal(inspectAudit(result(report)).unexpected.length, 1);
    assert.throws(
      () =>
        runAudits(
          () => result(report),
          () => {},
        ),
      /unexpected vulnerabilities/,
    );
  });
}

test('rejects a known GHSA attached to the wrong package', () => {
  const report = fixture();
  report.vulnerabilities.braces.via[0] = {
    ...report.vulnerabilities['node-forge'].via[0],
    name: 'braces',
    dependency: 'braces',
  };
  assert.equal(inspectAudit(result(report)).unexpected.length, 1);
});

test('rejects a new vulnerable package', () => {
  const report = fixture();
  report.vulnerabilities.other = {
    name: 'other',
    severity: 'moderate',
    via: [
      {
        name: 'other',
        dependency: 'other',
        severity: 'moderate',
        url: 'https://github.com/advisories/GHSA-xxxx-yyyy-zzzz',
      },
    ],
  };
  report.metadata.vulnerabilities.moderate++;
  report.metadata.vulnerabilities.total++;
  assert.equal(inspectAudit(result(report)).unexpected.length, 1);
});

test('rejects malformed JSON, error reports and incomplete reports', () => {
  for (const stdout of [
    '',
    'not json',
    'null',
    '{}',
    '{"error":{"code":"ENOAUDIT"}}',
  ]) {
    assert.throws(() => inspectAudit({ status: 1, stdout }));
  }
  const report = fixture();
  delete report.vulnerabilities.braces;
  assert.throws(() => inspectAudit(result(report)));
  const missingLink = fixture();
  missingLink.vulnerabilities.braces.via = ['missing'];
  assert.throws(
    () => inspectAudit(result(missingLink)),
    /Missing audit dependency/,
  );
});

test('rejects spawn failures, timeouts, signals and unexpected exit codes', () => {
  for (const failure of [
    { status: 2 },
    { status: null },
    { status: 1, signal: 'SIGTERM' },
    { status: 1, error: new Error('ETIMEDOUT') },
    { status: 1, error: new Error('ENOENT') },
  ]) {
    assert.throws(
      () => inspectAudit({ ...result(fixture()), ...failure }),
      /execution failed/,
    );
  }
  assert.throws(
    () =>
      runAudits(() => {
        throw new Error('spawn failed');
      }),
    /spawn failed/,
  );
});

test('runs both npm batch commands on Windows without cmd autorun', () => {
  const calls = [];
  runAudits(
    (command, args) => {
      calls.push([command, ...args]);
      return result(fixture());
    },
    () => {},
    'win32',
  );
  assert.deepEqual(calls, [
    ['cmd.exe', '/d', '/c', 'npm.cmd', 'audit', '--json'],
    ['cmd.exe', '/d', '/c', 'npm.cmd', 'audit', '--omit=dev', '--json'],
  ]);
});

test('runs both exact audit commands even when the full-tree audit finds an advisory', () => {
  const calls = [];
  const messages = [];
  assert.throws(
    () =>
      runAudits(
        (command, args, options) => {
          calls.push([command, args]);
          assert.equal(options.timeout, 120_000);
          const report = fixture();
          if (calls.length === 1) {
            report.vulnerabilities.deepmerge = {
              name: 'deepmerge',
              severity: 'low',
              via: [
                {
                  name: 'deepmerge',
                  dependency: 'deepmerge',
                  severity: 'low',
                  url: 'https://github.com/advisories/GHSA-xxxx-yyyy-zzzz',
                  range: '>=4.2.0 <=4.3.1',
                  title: 'Synthetic low severity advisory',
                },
              ],
              effects: [],
              range: '>=4.2.0',
              nodes: ['node_modules/deepmerge'],
              fixAvailable: {
                name: 'expo',
                version: '51.0.39',
                isSemVerMajor: true,
              },
            };
            report.metadata.vulnerabilities.low++;
            report.metadata.vulnerabilities.total++;
            return result(report);
          }
          return { status: null, signal: 'SIGTERM' };
        },
        (message) => messages.push(message),
        'linux',
      ),
    /Production tree: Audit execution failed/,
  );
  assert.deepEqual(calls, [
    ['npm', ['audit', '--json']],
    ['npm', ['audit', '--omit=dev', '--json']],
  ]);
  assert.ok(
    messages.some((message) =>
      message.includes(
        'deepmerge: GHSA-xxxx-yyyy-zzzz | low | affected >=4.2.0 <=4.3.1',
      ),
    ),
  );
  assert.ok(messages.some((message) => message.startsWith('Production tree:')));
});

test('summarizes clean results, accepted exceptions and new or expired findings distinctly', () => {
  const summary = formatAuditSummary([
    {
      label: 'Full tree',
      findings: {
        accepted: ['braces: GHSA-vfj7-8cjw-p6xm'],
        unexpected: [],
      },
    },
    {
      label: 'Production tree',
      findings: {
        accepted: [],
        unexpected: [
          {
            package: 'other',
            advisory: 'GHSA-xxxx-yyyy-zzzz',
            severity: 'low',
            title: 'New advisory',
            remediation: 'Review package update.',
          },
        ],
      },
    },
  ]);

  assert.match(summary, /No unexpected advisories/);
  assert.match(summary, /braces GHSA-vfj7-8cjw-p6xm \(existing exception\)/);
  assert.match(summary, /New or expired advisories require action/);
  assert.match(summary, /GHSA-xxxx-yyyy-zzzz/);
});

test('reports advisory scope and rejects an unrelated major-version suggestion as a fix', () => {
  const report = fixture();
  report.vulnerabilities.deepmerge = {
    name: 'deepmerge',
    severity: 'low',
    via: [
      {
        name: 'deepmerge',
        dependency: 'deepmerge',
        severity: 'low',
        url: 'https://github.com/advisories/GHSA-xxxx-yyyy-zzzz',
        range: '>=4.2.0 <=4.3.1',
        title: 'Synthetic low severity advisory',
      },
    ],
    effects: [],
    range: '>=4.2.0',
    nodes: ['node_modules/deepmerge'],
    fixAvailable: {
      name: 'expo',
      version: '51.0.39',
      isSemVerMajor: true,
    },
  };
  report.metadata.vulnerabilities.low++;
  report.metadata.vulnerabilities.total++;

  const [finding] = inspectAudit(result(report)).unexpected;
  assert.deepEqual(finding, {
    package: 'deepmerge',
    advisory: 'GHSA-xxxx-yyyy-zzzz',
    severity: 'low',
    affectedRange: '>=4.2.0 <=4.3.1',
    title: 'Synthetic low severity advisory',
    remediation:
      'npm proposes expo@51.0.39 (major version change; check compatibility), which does not replace deepmerge.',
  });
});

test('accepts a complete clean report and rejects inconsistent status', () => {
  const report = fixture();
  report.vulnerabilities = {};
  report.metadata.vulnerabilities = {
    info: 0,
    low: 0,
    moderate: 0,
    high: 0,
    critical: 0,
    total: 0,
  };
  assert.deepEqual(
    inspectAudit({ status: 0, stdout: JSON.stringify(report) }),
    { accepted: [], unexpected: [] },
  );
  assert.throws(() => inspectAudit(result(report)), /exit status/);
});

function picomatchReport() {
  return {
    auditReportVersion: 2,
    vulnerabilities: {
      picomatch: {
        name: 'picomatch',
        severity: 'high',
        range: '<=4.0.7',
        fixAvailable: false,
        via: [
          {
            name: 'picomatch',
            dependency: 'picomatch',
            severity: 'high',
            range: '<=4.0.7',
            url: 'https://github.com/advisories/GHSA-fc5q-39xc-vjpf',
            title: 'Repeated extglob ReDoS',
          },
        ],
      },
      tooling: { name: 'tooling', severity: 'high', via: ['picomatch'] },
    },
    metadata: {
      vulnerabilities: {
        info: 0,
        low: 0,
        moderate: 0,
        high: 2,
        critical: 0,
        total: 2,
      },
    },
  };
}

test('temporarily accepts only the exact picomatch advisory and its propagated chain', () => {
  const findings = inspectAudit(
    result(picomatchReport()),
    new Date('2026-11-17T12:00:00Z'),
  );
  assert.deepEqual(findings.unexpected, []);
  assert.equal(findings.accepted.length, 1);
  assert.match(
    findings.accepted[0],
    /expires 2026-12-01T00:00:00Z; vulnerability remains unfixed/,
  );
});

test('picomatch exception expires at the exact deadline and stays expired', () => {
  for (const date of ['2026-12-01T00:00:00Z', '2027-01-01T00:00:00Z']) {
    const findings = inspectAudit(result(picomatchReport()), new Date(date));
    assert.deepEqual(findings.accepted, []);
    assert.equal(findings.unexpected.length, 1);
    assert.match(findings.unexpected[0].reason, /Temporary exception expired/);
  }
  assert.equal(
    inspectAudit(
      result(picomatchReport()),
      new Date('2026-11-30T23:59:59.999Z'),
    ).accepted.length,
    1,
  );
  assert.throws(
    () => inspectAudit(result(picomatchReport()), new Date('invalid')),
    /Invalid audit policy/,
  );
});

test('picomatch acceptance cannot cover another advisory, package, range or severity', () => {
  for (const patch of [
    { url: 'https://github.com/advisories/GHSA-xxxx-yyyy-zzzz' },
    { name: 'other' },
    { dependency: 'other' },
    { range: '<=5.0.0' },
    { severity: 'critical' },
  ]) {
    const report = picomatchReport();
    Object.assign(report.vulnerabilities.picomatch.via[0], patch);
    const findings = inspectAudit(
      result(report),
      new Date('2026-11-17T12:00:00Z'),
    );
    assert.deepEqual(findings.accepted, []);
    assert.equal(findings.unexpected.length, 1);
  }
});

test('new advisories still fail when the accepted picomatch advisory is also present', () => {
  const report = picomatchReport();
  report.vulnerabilities.picomatch.via.push({
    ...report.vulnerabilities.picomatch.via[0],
    url: 'https://github.com/advisories/GHSA-xxxx-yyyy-zzzz',
  });
  const findings = inspectAudit(
    result(report),
    new Date('2026-11-17T12:00:00Z'),
  );
  assert.equal(findings.accepted.length, 1);
  assert.equal(findings.unexpected.length, 1);
});
