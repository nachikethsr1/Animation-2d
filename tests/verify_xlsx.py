"""Opens the workbook produced by tests/test-registration.js with a real OOXML
reader and checks the institute's layout. Run: python3 tests/verify_xlsx.py"""
import sys, zipfile, os
import openpyxl

path = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out.xlsx')
fails = []
def check(cond, label, detail=''):
    print(('  PASS  ' if cond else '  FAIL  ') + label + ('' if cond or not detail else '  [' + str(detail) + ']'))
    if not cond: fails.append(label)

print('\nWorkbook opened with a real OOXML reader (openpyxl)')
z = zipfile.ZipFile(path)
check(z.testzip() is None, 'zip CRCs are valid')
wb = openpyxl.load_workbook(path)
ws = wb.active
check(ws.max_column == 32, 'exactly 32 columns', ws.max_column)
check(ws.max_row == 3, 'header row + one row per registration', ws.max_row)
check(ws.freeze_panes == 'A2', 'header row is frozen', ws.freeze_panes)
check(ws.auto_filter.ref == 'A1:AF3', 'autofilter covers all columns', ws.auto_filter.ref)
check(bool(ws['A1'].font.b), 'header is bold')
check(ws['A1'].fill.fgColor.rgb in ('FF1D3557', '001D3557'), 'header carries the portal navy fill', ws['A1'].fill.fgColor.rgb)
check(ws.column_dimensions['B'].width >= 24, 'columns have widths', ws.column_dimensions['B'].width)
head = [ws.cell(row=1, column=c).value for c in range(1, 33)]
check(head[0] == 'ಕ್ರ.ಸಂ.', 'column 1 header is ಕ್ರ.ಸಂ.')
check(head[1] == 'ಹೆಸರು', 'column 2 header is ಹೆಸರು')
check(head[19] == 'ತರಬೇತಿ ಶೀರ್ಷಿಕೆ', 'column 20 header is the training title')
check(head[22] == 'ಪ್ರಶ್ನೆ 1 ಉತ್ತರ' and head[31] == 'ಪ್ರಶ್ನೆ 10 ಉತ್ತರ', 'columns 23-32 are the ten answers')
r1 = [ws.cell(row=2, column=c).value for c in range(1, 33)]
check(r1[0] == 1, 'serial number is a number', r1[0])
check(r1[13] == '0012345678', 'KGID keeps leading zeros and stays text', r1[13])
check(isinstance(r1[8], str) and r1[8] == '9876543210', 'phone is stored as text', r1[8])
check(r1[10] == '04-11-2026', 'attendance date is formatted dd-mm-yyyy', r1[10])
check(r1[12] == '01-06-2010', 'service join date is formatted dd-mm-yyyy', r1[12])
check(r1[1] == 'ರಮೇಶ್ ಎಂ', 'Kannada name survives the round trip', r1[1])
check(any('ನಿಯಮ' in str(v) or 'ದಿನ' in str(v) or 'ಲಕ್ಷ' in str(v) for v in r1[22:32]), 'answers are readable Kannada text')
r2 = [ws.cell(row=3, column=c).value for c in range(1, 33)]
check(r2[0] == 2 and r2[1] == 'ಸುಜಾತಾ ಕೆ', 'second participant is a separate row', (r2[0], r2[1]))
check(len(set(map(str, r1))) > 10, 'row content is not blank')

print('\n' + ('workbook OK' if not fails else 'workbook FAILED: ' + ', '.join(fails)))
sys.exit(1 if fails else 0)
