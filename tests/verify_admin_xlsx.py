"""Opens the pre-test and post-test workbooks produced by
tests/test-admin-dashboard.js with a real OOXML reader and checks that the
reports are usable: real sheets, Kannada headings, one row per student, and
the per-question analysis where it belongs.
Run: python3 tests/verify_admin_xlsx.py"""
import os, sys, zipfile
import openpyxl

HERE = os.path.dirname(os.path.abspath(__file__))
fails = []


def check(cond, label, detail=''):
    print(('  PASS  ' if cond else '  FAIL  ') + label + ('' if cond or not detail else '  [' + str(detail) + ']'))
    if not cond:
        fails.append(label)


def open_wb(name):
    path = os.path.join(HERE, name)
    z = zipfile.ZipFile(path)
    check(z.testzip() is None, name + ': zip CRCs are valid')
    return openpyxl.load_workbook(path)


print('\nPre-test report (openpyxl)')
wb = open_wb('out-pre.xlsx')
check(len(wb.sheetnames) == 1, 'one sheet per training', wb.sheetnames)
ws = wb.active
check(ws.max_row >= 3, 'a header row plus the attending students', ws.max_row)
check(ws.freeze_panes == 'A2', 'the header row is frozen')
check(bool(ws.auto_filter.ref), 'an autofilter is declared', ws.auto_filter.ref)
head = [ws.cell(row=1, column=c).value for c in range(1, ws.max_column + 1)]
check(head[0] == 'ಕ್ರ.ಸಂ.', 'column 1 is the serial number', head[0])
check(head[1] == 'ಹೆಸರು', 'column 2 is the name', head[1])
check('ಕೆ.ಜಿ.ಐ.ಡಿ' in head[2], 'column 3 is the KGID', head[2])
check('ಇ-ಮೇಲ್' in head[3], 'column 4 is the email', head[3])
check(any(str(h).startswith('Q1') for h in head), 'the questions are Q1..Qn columns', head[-4:])
check(any('ಸ್ಥಿತಿ' in str(h) for h in head), 'the attempt status is a column')
names = [ws.cell(row=r, column=2).value for r in range(2, ws.max_row + 1)]
check('ರಮೇಶ್ ಎಂ' in names and 'ಸುಜಾತಾ ಕೆ' in names,
      'both attending students are in the workbook even though the search box was empty', names)
kgids = [ws.cell(row=r, column=3).value for r in range(2, ws.max_row + 1)]
check(all(isinstance(k, str) for k in kgids), 'KGIDs stay text (leading zeros survive)', kgids)
q1col = head.index(next(h for h in head if str(h).startswith('Q1'))) + 1
check(ws.cell(row=2, column=q1col).value == 'ಆಯ್ಕೆ ಎ', 'the chosen answer is written for Q1',
      ws.cell(row=2, column=q1col).value)

print('\nPost-test report (openpyxl)')
wb2 = open_wb('out-post.xlsx')
check(wb2.sheetnames == ['ಅಂತ್ಯ ಪರೀಕ್ಷೆ', 'ಪ್ರಶ್ನೆ ವಿಶ್ಲೇಷಣೆ', 'ಉತ್ತರಗಳು'],
      'three sheets: students, question analysis, answers', wb2.sheetnames)
main = wb2['ಅಂತ್ಯ ಪರೀಕ್ಷೆ']
h = [main.cell(row=1, column=c).value for c in range(1, main.max_column + 1)]
for label in ['ಹೆಸರು', 'ಕೆ.ಜಿ.ಐ.ಡಿ', 'ಇ-ಮೇಲ್', 'ಸರಿ ಉತ್ತರಗಳು', 'ಅಂಕ', 'ಶೇಕಡಾವಾರು', 'ಫಲಿತಾಂಶ', 'ಸಲ್ಲಿಸಿದ ದಿನಾಂಕ']:
    check(label in h, 'the main sheet has a ' + label + ' column')
check(main.max_row == 3, 'one row per submitted paper', main.max_row)

analysis = wb2['ಪ್ರಶ್ನೆ ವಿಶ್ಲೇಷಣೆ']
check(analysis.max_row >= 9, 'every option of every question is a row', analysis.max_row)
ah = [analysis.cell(row=1, column=c).value for c in range(1, analysis.max_column + 1)]
check('ಆಯ್ಕೆ' in ah and 'ಶಿಬಿರಾರ್ಥಿಗಳು' in ah and 'ಸರಿ ಉತ್ತರ' in ah,
      'the analysis carries option, student count and the correct flag', ah)
rows = [[analysis.cell(row=r, column=c).value for c in range(1, 7)] for r in range(2, analysis.max_row + 1)]
correct_rows = [r for r in rows if r[5] == 'ಹೌದು']
check(len(correct_rows) == 2, 'one correct option is flagged per question', len(correct_rows))
check(any(r[3] == 2 for r in rows), 'an option chosen by both students shows 2', rows)

ans = wb2['ಉತ್ತರಗಳು']
check(ans.cell(row=1, column=4).value == 'Q1', 'the answer sheet starts the per-question columns at Q1',
      ans.cell(row=1, column=4).value)
v = ans.cell(row=2, column=4).value
check(isinstance(v, str) and ('✔' in v or '✘' in v), 'each answer carries a correct / wrong mark', v)

print('\n' + ('admin workbooks OK' if not fails else 'admin workbooks FAILED: ' + ', '.join(fails)))
sys.exit(1 if fails else 0)
