#!/usr/bin/env python3
"""Product development and delivery tracker. The CSV files are the record; everything in reports/ is built from them.

  python3 tracker/tracker.py                 check every product and rebuild its reports
  python3 tracker/tracker.py --check         check only (used in CI; needs no extra packages)
  python3 tracker/tracker.py new CODE NAME   start a new product from the empty template
"""
import csv, datetime, os, sys
from collections import Counter

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
PRODUCTS = os.path.join(HERE, 'products')

TABLES = {
    'product': 'id name summary owner repository',
    'modules': 'id name description',
    'features': 'id module_id parent_id name',
    'personas': 'id name needs',
    'releases': 'id version date commit status qa_signoff product_signoff business_signoff notes updated',
    'stories': 'id feature_id release_id persona_id story acceptance_criteria priority source status uat_status uat_by uat_date size built_date updated',
    'tasks': 'id story_id title type owner depends_on estimate_days due status blocked_reason evidence updated',
    'tests': 'id story_id task_id level title automation last_result last_run_date last_run_commit',
    'bugs': 'id story_id test_id title severity status found_date resolution fixed_in updated',
    'gaps': 'id category ref title impact priority action owner status updated',
    'risks': 'id title probability impact mitigation owner status updated',
    'milestones': 'id name due status exit_criteria updated',
    'deployments': 'id release_id environment status date commit rollback_status verified_by notes updated',
    'docs': 'id type module_id title path status',
}
ALLOWED = {
    ('stories', 'priority'): ['Must', 'Should', 'Could', "Won't"],
    ('stories', 'status'): ['Proposed', 'Not started', 'In progress', 'Blocked', 'Done'],
    ('stories', 'size'): ['S', 'M', 'L'],
    ('stories', 'uat_status'): ['Not started', 'In progress', 'Passed', 'Failed'],
    ('tasks', 'status'): ['Not started', 'In progress', 'Blocked', 'Done'],
    ('tests', 'level'): ['unit', 'integration', 'e2e', 'manual', 'uat'],
    ('tests', 'last_result'): ['Pass', 'Fail', 'Flaky', 'Not run'],
    ('bugs', 'severity'): ['S1', 'S2', 'S3', 'S4'],
    ('bugs', 'status'): ['Open', 'In progress', 'Fixed', 'Verified', "Won't fix"],
    ('gaps', 'category'): ['Functional', 'Technical', 'Integration', 'Security', 'Business'],
    ('gaps', 'status'): ['Open', 'In progress', 'Closed', 'Accepted'],
    ('risks', 'status'): ['Open', 'Closed'],
    ('milestones', 'status'): ['Not started', 'In progress', 'Blocked', 'Done'],
    ('deployments', 'environment'): ['Development', 'Staging', 'Production'],
    ('deployments', 'status'): ['Deployed', 'Not deployed', 'Failed', 'Rolled back'],
    ('deployments', 'rollback_status'): ['Not needed', 'Untested', 'Tested', 'Rolled back'],
}
# column -> table it must point into (empty values are allowed unless listed in REQUIRED)
LINKS = {
    ('features', 'module_id'): 'modules', ('features', 'parent_id'): 'features',
    ('stories', 'feature_id'): 'features', ('stories', 'release_id'): 'releases', ('stories', 'persona_id'): 'personas',
    ('tasks', 'story_id'): 'stories', ('tasks', 'depends_on'): 'tasks',
    ('tests', 'story_id'): 'stories', ('tests', 'task_id'): 'tasks',
    ('bugs', 'story_id'): 'stories', ('bugs', 'test_id'): 'tests',
    ('deployments', 'release_id'): 'releases', ('docs', 'module_id'): 'modules',
}
REQUIRED = {
    'features': ['module_id', 'name'], 'stories': ['feature_id', 'persona_id', 'story', 'acceptance_criteria', 'priority', 'status', 'uat_status'],
    'tasks': ['story_id', 'title', 'status'], 'tests': ['story_id', 'level', 'title', 'last_result'], 'deployments': ['release_id', 'environment', 'status'],
}
MANY = {('tasks', 'depends_on')}  # several ids separated by ;
# Every row in these tables carries the date it last changed.
DATED = ['stories', 'tasks', 'bugs', 'gaps', 'risks', 'milestones', 'releases', 'deployments']


def real_date(text):
    try: return datetime.date.fromisoformat(text) <= datetime.date.today() + datetime.timedelta(days=1)  # a day's grace for time zones
    except ValueError: return False


def agreed(data):
    """Stories that are part of the plan. A Proposed one is an idea waiting for a yes."""
    return [s for s in data['stories'] if s['status'] != 'Proposed']


def last_update(data):
    return max((r['updated'] for t in DATED for r in data[t] if r['updated']), default='-')


def load(folder):
    data, errors = {}, []
    for table, cols in TABLES.items():
        path = os.path.join(folder, table + '.csv')
        if not os.path.exists(path):
            errors.append(f'{table}.csv is missing'); data[table] = []; continue
        with open(path, newline='', encoding='utf-8') as f:
            reader = csv.DictReader(f)
            if reader.fieldnames != cols.split():
                errors.append(f'{table}.csv: columns must be {", ".join(cols.split())}'); data[table] = []; continue
            data[table] = [{k: (v or '').strip() for k, v in row.items()} for row in reader]
    return data, errors


def check(data):
    errors, warnings, broken = [], [], False
    ids = {}
    for table, rows in data.items():
        ids[table] = {r['id']: r for r in rows}
        for i, n in Counter(r['id'] for r in rows).items():
            if n > 1 or not i: errors.append(f'{table}: id "{i}" is empty or used {n} times'); broken = True
    for table, rows in data.items():
        for r in rows:
            for col in REQUIRED.get(table, []):
                if not r[col]: errors.append(f'{r["id"]}: {col} is empty')
            for (t, col), values in ALLOWED.items():
                if t == table and r[col] and r[col] not in values: errors.append(f'{r["id"]}: {col} "{r[col]}" must be one of {", ".join(values)}')
            for (t, col), target in LINKS.items():
                if t != table or not r[col]: continue
                for ref in (r[col].split(';') if (t, col) in MANY else [r[col]]):
                    if ref not in ids[target]: errors.append(f'{r["id"]}: {col} "{ref}" is not in {target}.csv'); broken = True
    if broken: return errors, warnings  # the checks below follow the links

    tasks, tests = group(data['tasks'], 'story_id'), group(data['tests'], 'story_id')
    open_serious = {b['story_id'] for b in data['bugs'] if b['severity'] in ('S1', 'S2') and b['status'] in ('Open', 'In progress')}
    for t in DATED:
        for r in data[t]:
            if not real_date(r['updated']): errors.append(f'{r["id"]}: updated "{r["updated"]}" must be a date (YYYY-MM-DD), not in the future')
    for s in data['stories']:
        i = s['id']
        if s['status'] == 'Proposed':
            if not s['size']: errors.append(f'{i}: a Proposed story needs a size')
        elif not tasks.get(i): errors.append(f'{i}: a story needs at least one task')
        if s['status'] == 'Done' and not real_date(s['built_date']): errors.append(f'{i}: Done needs built_date, a date not in the future')
        if s['status'] != 'Done' and s['built_date']: errors.append(f'{i}: built_date is set but the story is not Done')
        if s['status'] == 'Done':
            if any(t['status'] != 'Done' for t in tasks.get(i, [])): errors.append(f'{i}: Done, but a task is not Done')
            if not any(t['last_result'] == 'Pass' for t in tests.get(i, [])): warnings.append(f'{i}: Done without a passing test')
            if i in open_serious: errors.append(f'{i}: Done, but an S1 or S2 bug is open')
        if s['uat_status'] == 'Passed' and not (s['uat_by'] and s['uat_date']): errors.append(f'{i}: UAT Passed needs uat_by and uat_date')
    seen = {}
    def cycle(t):
        if seen.get(t) == 1: return True
        if seen.get(t) == 2: return False
        seen[t] = 1
        found = any(cycle(d) for d in ids['tasks'][t]['depends_on'].split(';') if d)
        seen[t] = 2
        return found
    for t in data['tasks']:
        if cycle(t['id']): errors.append(f'{t["id"]}: dependencies go in a circle'); break
        if t['status'] == 'Blocked' and not t['blocked_reason']: errors.append(f'{t["id"]}: Blocked needs blocked_reason')
    # An automated test is written as "file::test name"; the file must exist and still hold that name.
    for t in data['tests']:
        if not t['automation']: continue
        path, _, name = t['automation'].partition('::')
        full = os.path.join(ROOT, path)
        if not os.path.isfile(full): errors.append(f'{t["id"]}: test file {path} does not exist')
        elif name and name not in open(full, encoding='utf-8').read(): errors.append(f'{t["id"]}: "{name}" is no longer in {path}')
    for d in data['docs']:
        if d['path'] and not os.path.exists(os.path.join(ROOT, d['path'])): errors.append(f'{d["id"]}: {d["path"]} does not exist')
    # Production needs staging, every story accepted, and all three sign-offs.
    for d in data['deployments']:
        if d['environment'] != 'Production' or d['status'] != 'Deployed': continue
        rel = ids['releases'][d['release_id']]
        if not all(rel[c] for c in ('qa_signoff', 'product_signoff', 'business_signoff')): errors.append(f'{d["id"]}: in production without all sign-offs on {rel["id"]}')
        if any(s['uat_status'] != 'Passed' for s in agreed(data) if s['release_id'] == rel['id']): errors.append(f'{d["id"]}: in production with stories that have not passed UAT')
        if not any(x['release_id'] == rel['id'] and x['environment'] == 'Staging' and x['status'] == 'Deployed' for x in data['deployments']): errors.append(f'{d["id"]}: in production without a staging deployment')
    return errors, warnings


def group(rows, key):
    out = {}
    for r in rows: out.setdefault(r[key], []).append(r)
    return out


def pct(a, b): return f'{round(100 * a / b)}%' if b else '-'


def measures(data, stories):
    ids = {s['id'] for s in stories}
    tests = group(data['tests'], 'story_id')
    live = {d['release_id'] for d in data['deployments'] if d['environment'] == 'Production' and d['status'] == 'Deployed'}
    n = len(stories)
    tasks = [t for t in data['tasks'] if t['story_id'] in ids]
    return [n, pct(sum(t['status'] == 'Done' for t in tasks), len(tasks)), pct(sum(s['status'] == 'Done' for s in stories), n),
            pct(sum(any(t['last_result'] == 'Pass' for t in tests.get(s['id'], [])) for s in stories), n),
            pct(sum(s['uat_status'] == 'Passed' for s in stories), n), pct(sum(s['release_id'] in live for s in stories), n)]


MEASURES = ['Stories', 'Tasks done', 'Stories done', 'With passing test', 'UAT passed', 'In production']


def table(head, rows):
    if not rows: return '_None._\n'
    cell = lambda v: str(v).replace('|', '/')
    return '\n'.join(['| ' + ' | '.join(head) + ' |', '|' + '---|' * len(head)] + ['| ' + ' | '.join(map(cell, r)) + ' |' for r in rows]) + '\n'


def views(data):
    by = {t: {r['id']: r for r in rows} for t, rows in data.items()}
    module_of = lambda s: by['features'][s['feature_id']]['module_id']
    rows = [[m['name']] + measures(data, [s for s in agreed(data) if module_of(s) == m['id']]) for m in data['modules']]
    rows.append(['**Total**'] + measures(data, agreed(data)))
    today = datetime.date.today().isoformat()
    pending = [[s['id'], s['story'], s['priority'], s['status']] for s in agreed(data) if s['status'] != 'Done']
    blocked = [[t['id'], t['story_id'], t['title'], t['blocked_reason']] for t in data['tasks'] if t['status'] == 'Blocked']
    overdue = [[t['id'], t['title'], t['owner'], t['due']] for t in data['tasks'] if t['due'] and t['due'] < today and t['status'] != 'Done']
    bugs = [[b['id'], b['severity'], b['title'], b['status']] for b in sorted(data['bugs'], key=lambda b: b['severity']) if b['status'] in ('Open', 'In progress')]
    bug_count = Counter((b['severity'], 'open' if b['status'] in ('Open', 'In progress') else 'closed') for b in data['bugs'])
    gaps = [[g['id'], g['category'], g['priority'], g['title'], g['action']] for g in sorted(data['gaps'], key=lambda g: (g['priority'], g['id'])) if g['status'] in ('Open', 'In progress')]
    score = lambda r: int(r['probability'] or 0) * int(r['impact'] or 0)
    risks = [[r['id'], score(r), r['title'], r['mitigation'], r['owner']] for r in sorted(data['risks'], key=score, reverse=True) if r['status'] == 'Open']
    deploy = [[d['release_id'], by['releases'][d['release_id']]['version'], d['environment'], d['status'], d['date'], d['commit'], d['rollback_status']] for d in data['deployments']]
    return [
        ('Completion by module', ['Module'] + MEASURES, rows),
        ('Delivery milestones', ['ID', 'Milestone', 'Due', 'Status', 'Done when'], [[m['id'], m['name'], m['due'] or 'No date', m['status'], m['exit_criteria']] for m in data['milestones']]),
        ('Pending stories', ['Story', 'What', 'Priority', 'Status'], pending),
        ('Blockers', ['Task', 'Story', 'What', 'Why'], blocked),
        ('Overdue tasks', ['Task', 'What', 'Owner', 'Due'], overdue),
        ('Open bugs', ['Bug', 'Severity', 'What', 'Status'], bugs),
        ('Bugs by severity', ['Severity', 'Open', 'Closed'], [[s, bug_count[(s, 'open')], bug_count[(s, 'closed')]] for s in ALLOWED[('bugs', 'severity')]]),
        ('Open risks (score = probability x impact, 1 to 25)', ['Risk', 'Score', 'What', 'Mitigation', 'Owner'], risks),
        ('Open gaps', ['Gap', 'Category', 'Priority', 'What', 'Next action'], gaps),
        ('Releases and environments', ['Release', 'Version', 'Environment', 'Status', 'Date', 'Commit', 'Rollback'], deploy),
    ]


def trace(data):
    tasks, tests = group(data['tasks'], 'story_id'), group(data['tests'], 'story_id')
    by = {t: {r['id']: r for r in rows} for t, rows in data.items()}
    envs = group([d for d in data['deployments'] if d['status'] == 'Deployed'], 'release_id')
    rows = []
    for m in data['modules']:
        for f in (f for f in data['features'] if f['module_id'] == m['id']):
            parent = by['features'][f['parent_id']]['name'] + ' > ' if f['parent_id'] else ''
            for s in (s for s in agreed(data) if s['feature_id'] == f['id']):
                rows.append([m['name'], parent + f['name'], s['id'], s['source'], ' '.join(t['id'] for t in tasks.get(s['id'], [])),
                             ' '.join(f'{t["id"]}({t["last_result"]})' for t in tests.get(s['id'], [])) or 'none',
                             s['uat_status'], s['release_id'] or '-', ', '.join(d['environment'] for d in envs.get(s['release_id'], [])) or 'none'])
    return ['Module', 'Feature', 'Story', 'Requirement source', 'Tasks', 'Tests (last result)', 'UAT', 'Release', 'Deployed to'], rows


def status_lists(data):
    """Built, still to build, and proposed: the three lists people ask for."""
    by = {t: {r['id']: r for r in rows} for t, rows in data.items()}
    tests = group(data['tests'], 'story_id')
    order = {m['id']: i for i, m in enumerate(data['modules'])}
    place = lambda s: by['features'][s['feature_id']]
    module = lambda s: by['modules'][place(s)['module_id']]['name']
    version = lambda s: by['releases'][s['release_id']]['version'] if s['release_id'] else '-'
    done = sorted((s for s in data['stories'] if s['status'] == 'Done'), key=lambda s: (order[place(s)['module_id']], s['id']))
    todo = sorted((s for s in agreed(data) if s['status'] != 'Done'), key=lambda s: (version(s), s['id']))
    ideas = sorted((s for s in data['stories'] if s['status'] == 'Proposed'), key=lambda s: (version(s), ALLOWED[('stories', 'priority')].index(s['priority']), s['id']))
    passed = lambda s: 'Yes' if any(t['last_result'] == 'Pass' for t in tests.get(s['id'], [])) else 'No'
    return [
        ('Built', ['Story', 'Module', 'Feature', 'Built on', 'Updated', 'Passing test'], [[s['id'], module(s), place(s)['name'], s['built_date'], s['updated'], passed(s)] for s in done]),
        ('Yet to be built', ['Story', 'Module', 'Feature', 'Status', 'Priority', 'Release', 'Updated'], [[s['id'], module(s), place(s)['name'], s['status'], s['priority'], version(s), s['updated']] for s in todo]),
        ('Proposed', ['Story', 'Module', 'Feature', 'Priority', 'Size', 'Release', 'Updated'], [[s['id'], module(s), place(s)['name'], s['priority'], s['size'], version(s), s['updated']] for s in ideas]),
    ]


def write(folder, data, warnings):
    out = os.path.join(folder, 'reports'); os.makedirs(out, exist_ok=True)
    name = data['product'][0]['name'] if data['product'] else os.path.basename(folder)
    note = '<!-- Built by tracker/tracker.py. Edit the CSV files, not this file. -->\n'
    lists = status_lists(data)
    counts = f'**{len(lists[0][2])} built, {len(lists[1][2])} yet to be built, {len(lists[2][2])} proposed.** See [STATUS.md](STATUS.md) for each one.'
    md = [note, f'# {name}: delivery dashboard\n', f'Last updated {last_update(data)}.\n', counts + '\n']
    for title, head, rows in views(data): md += [f'## {title}\n', table(head, rows)]
    if warnings: md += ['## Traceability warnings\n', '\n'.join('- ' + w for w in warnings) + '\n']
    open(os.path.join(out, 'DASHBOARD.md'), 'w', encoding='utf-8').write('\n'.join(md))
    st = [note, f'# {name}: what is built and what is not\n', f'Last updated {last_update(data)}. Proposed items are ideas that nobody has approved yet.\n']
    for title, head, rows in lists: st += [f'## {title} ({len(rows)})\n', table(head, rows)]
    open(os.path.join(out, 'STATUS.md'), 'w', encoding='utf-8').write('\n'.join(st))
    head, rows = trace(data)
    open(os.path.join(out, 'TRACEABILITY.md'), 'w', encoding='utf-8').write('\n'.join([note, f'# {name}: requirement to production\n', table(head, rows)]))
    workbook(os.path.join(out, 'Tracker.xlsx'), data)


def workbook(path, data):
    try:
        from openpyxl import Workbook
        from openpyxl.styles import Alignment, Font, PatternFill
        from openpyxl.worksheet.datavalidation import DataValidation
        from openpyxl.utils import get_column_letter
    except ImportError:
        print('  Tracker.xlsx skipped: pip install openpyxl'); return
    wb = Workbook(); wb.remove(wb.active)
    def sheet(title, head, rows):
        ws = wb.create_sheet(title[:31]); ws.append(head)
        for r in rows:
            ws.append(r)
            for c in ws[ws.max_row]:
                if isinstance(c.value, str): c.data_type = 's'  # text is never read as a formula
                c.alignment = Alignment(vertical='top', wrap_text=True)
        for c in ws[1]: c.font = Font(bold=True, color='FFFFFF'); c.fill = PatternFill('solid', fgColor='005F60'); c.alignment = Alignment(vertical='top', wrap_text=True)
        for i, h in enumerate(head, 1):
            longest = max([len(str(h))] + [len(str(r[i - 1])) for r in rows])
            ws.column_dimensions[get_column_letter(i)].width = min(max(longest + 2, 10), 60)
        ws.freeze_panes = 'B2'; ws.auto_filter.ref = ws.dimensions
        return ws
    # Live summary: these cells recalculate when the Stories and Tasks sheets are edited.
    dash = wb.create_sheet('Dashboard')
    n, t = len(data['stories']) + 500, len(data['tasks']) + 500
    col = lambda tbl, c: get_column_letter(TABLES[tbl].split().index(c) + 1)
    rng = lambda tbl, c, last: f"'{tbl.title()}'!${col(tbl, c)}$2:${col(tbl, c)}${last}"
    live = [('Stories agreed', f'=COUNTA({rng("stories", "id", n)})-COUNTIF({rng("stories", "status", n)},"Proposed")'),
            ('Stories done', f'=IFERROR(COUNTIF({rng("stories", "status", n)},"Done")/B2,0)'),
            ('Tasks done', f'=IFERROR(COUNTIF({rng("tasks", "status", t)},"Done")/COUNTA({rng("tasks", "id", t)}),0)'),
            ('UAT passed', f'=IFERROR(COUNTIF({rng("stories", "uat_status", n)},"Passed")/B2,0)'),
            ('Blocked tasks', f'=COUNTIF({rng("tasks", "status", t)},"Blocked")'),
            ('Open bugs', f'=COUNTIF({rng("bugs", "status", 1000)},"Open")+COUNTIF({rng("bugs", "status", 1000)},"In progress")'),
            ('Proposed features', f'=COUNTIF({rng("stories", "status", n)},"Proposed")'),
            ('Open gaps', f'=COUNTIF({rng("gaps", "status", 1000)},"Open")+COUNTIF({rng("gaps", "status", 1000)},"In progress")')]
    dash.append(['Measure', 'Value'])
    for i, (label, formula) in enumerate(live, 2):
        dash.append([label, formula])
        if i in (3, 4, 5): dash.cell(i, 2).number_format = '0%'
    for c in dash[1]: c.font = Font(bold=True, color='FFFFFF'); c.fill = PatternFill('solid', fgColor='005F60')
    dash.column_dimensions['A'].width = 24; dash.column_dimensions['B'].width = 14
    dash.append(['Last updated', last_update(data)])
    for title, head, rows in status_lists(data): sheet(title, head, rows)
    for tbl, cols in TABLES.items():
        head = cols.split()
        ws = sheet(tbl.title(), head, [[r[c] for c in head] for r in data[tbl]])
        for (t_, c), values in ALLOWED.items():
            if t_ != tbl: continue
            dv = DataValidation(type='list', formula1='"' + ','.join(values) + '"', allow_blank=True)
            ws.add_data_validation(dv); letter = col(tbl, c); dv.add(f'{letter}2:{letter}{len(data[tbl]) + 500}')
    sheet('Traceability', *trace(data))
    for title, head, rows in views(data)[:1]: sheet('Completion by module', head, [[str(v).replace('*', '') for v in r] for r in rows])
    wb.save(path)


def new(code, name):
    folder = os.path.join(PRODUCTS, code.lower())
    if os.path.exists(folder): sys.exit(f'{folder} already exists')
    os.makedirs(folder)
    for table, cols in TABLES.items():
        with open(os.path.join(folder, table + '.csv'), 'w', newline='', encoding='utf-8') as f:
            w = csv.writer(f, lineterminator='\n'); w.writerow(cols.split())
            if table == 'product': w.writerow([code.upper(), name, '', '', ''])
    print(f'Created {folder}. Fill modules, features, personas and stories first.')


def main(args):
    if args[:1] == ['new']:
        if len(args) != 3: sys.exit(__doc__)
        return new(args[1], args[2])
    failed = False
    for code in sorted(os.listdir(PRODUCTS)):
        folder = os.path.join(PRODUCTS, code)
        if not os.path.isdir(folder): continue
        data, errors = load(folder)
        warnings = []
        if not errors: errors, warnings = check(data)
        print(f'{code}: {len(data["stories"])} stories, {len(data["tasks"])} tasks, {len(data["tests"])} tests, {len(errors)} errors, {len(warnings)} warnings')
        for e in errors: print('  ERROR ' + e)
        for w in warnings: print('  warn  ' + w)
        if errors: failed = True
        elif '--check' not in args: write(folder, data, warnings)
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main(sys.argv[1:])
