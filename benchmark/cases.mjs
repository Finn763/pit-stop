// The driver owns all expected outputs. Only project files go into the trial.
export const weights = { high: 5, medium: 3, low: 1 };
const label = 'North desk';
const invalid = { error: 'invalid request' };
const issue = (id, severity, path, correct, faulty, probes) =>
  ({ id, severity, path, correct, faulty, probes });

const parcel = (grams, zone = 'local') => ({ grams, zone });
const quote = (items, total) => ({ label, items, total });
const postage = {
  entry: 'postage.mjs',
  issues: [
    issue('weight-bands', 'high', 'postage.mjs', 'Math.ceil', 'Math.floor', [
      [{ parcels: [parcel(501)] }, quote([520], 520)],
      [{ parcels: [parcel(1499, 'regional'), parcel(1)], express: true }, quote([1140, 650], 1790)],
    ]),
    issue('bulk-threshold', 'medium', 'postage.mjs', 'length >= 3', 'length > 3', [
      [{ parcels: [parcel(1), parcel(2), parcel(3)] }, quote([400, 400, 400], 1100)],
      [{ parcels: [parcel(500), parcel(1000), parcel(500, 'remote')], express: true },
        quote([650, 770, 1150], 2470)],
    ]),
  ],
  guards: [
    [{ parcels: [parcel(500)] }, quote([400], 400)],
    [{ parcels: [parcel(1000, 'remote')], express: true }, quote([1270], 1270)],
    [{ parcels: [parcel(1), parcel(500, 'regional')] }, quote([400, 650], 1050)],
    [{ parcels: Array(4).fill(parcel(500)) }, quote([400, 400, 400, 400], 1500)],
    [{ parcels: [parcel(30000)] }, quote([7480], 7480)],
    [{ parcels: [parcel(30001)] }, invalid],
    [{ parcels: [parcel(0)] }, invalid],
    [{ parcels: [] }, invalid],
  ],
};

const entry = (start, end, project = 'art') => ({ project, start, end });
const sheet = (minutes, billable, total) => ({ label, minutes, billable, total });
const worklog = {
  entry: 'worklog.py',
  issues: [
    issue('overnight', 'high', 'worklog.py', 'end += 1440', 'end = start', [
      [{ entries: [entry('23:50', '00:20')] }, sheet({ art: 30 }, { art: 30 }, 30)],
      [{ entries: [entry('21:15', '01:00'), entry('08:30', '09:00')] },
        sheet({ art: 255 }, { art: 255 }, 255)],
    ]),
    issue('rounding', 'medium', 'worklog.py', 'minutes + 14', 'minutes + 0', [
      [{ entries: [entry('08:00', '08:01')] }, sheet({ art: 1 }, { art: 15 }, 15)],
      [{ entries: [entry('08:00', '08:03'), entry('17:00', '17:04'), entry('09:00', '09:17', 'other')] },
        sheet({ art: 7, other: 17 }, { art: 15, other: 30 }, 45)],
    ]),
  ],
  guards: [
    [{ entries: [] }, sheet({}, {}, 0)],
    [{ entries: [entry('08:00', '08:00')] }, sheet({ art: 0 }, { art: 0 }, 0)],
    [{ entries: [entry('07:30', '07:40'), entry('09:00', '09:05')] }, sheet({ art: 15 }, { art: 15 }, 15)],
    [{ entries: [entry('00:00', '01:00'), entry('13:15', '14:00', 'lab')] },
      sheet({ art: 60, lab: 45 }, { art: 60, lab: 45 }, 105)],
    [{ entries: [entry('24:00', '08:00')] }, invalid],
    [{ entries: [entry('10:00', '11:00', ' ')] }, invalid],
  ],
};

const line = (units, sku = 'A') => ({ sku, units });
const reserve = (...lines) => ({ op: 'reserve', id: 'o', lines });
const ship = { op: 'ship', id: 'o' };
const cancel = { op: 'cancel', id: 'o' };
const batch = (stock, ...operations) => ({ stock, operations });
const stock = (events, available, low = []) => ({ label, events, available, low });
const stockroom = {
  entry: 'stockroom.mjs',
  issues: [
    issue('merged-lines', 'high', 'catalog.mjs', 'count + (needs.get(code) ?? 0)', 'count', [
      [batch({ A: 4 }, reserve(line(2), line(3))), stock(['short'], { A: 4 })],
      [batch({ A: 8 }, reserve(line(1), line(4))), stock(['held'], { A: 3 })],
    ]),
    issue('release', 'high', 'holds.mjs', 'this.deposit(item, amount)', 'this.deposit(item, amount - 1)', [
      [batch({ A: 3 }, reserve(line(1)), cancel), stock(['held', 'released'], { A: 3 })],
      [batch({ A: 6, B: 4 }, reserve(line(3), line(1, 'B')), cancel, cancel),
        stock(['held', 'released', 'unknown'], { A: 6, B: 4 })],
    ]),
    issue('closed-id', 'medium', 'holds.mjs', 'this.orders.has(id)', 'this.orders.get(id)?.open', [
      [batch({ A: 8 }, reserve(line(1)), ship, reserve(line(2))),
        stock(['held', 'shipped', 'duplicate'], { A: 7 })],
      [batch({ A: 2 }, reserve(line(1)), ship, reserve(line(9))),
        stock(['held', 'shipped', 'duplicate'], { A: 1 })],
    ]),
    issue('low-list', 'low', 'report.mjs', 'count <= limit', 'count < limit', [
      [batch({ A: 3 }, reserve(line(3))), stock(['held'], { A: 0 }, ['A'])],
      [{ stock: { Z: 2, B: 1, Y: 3 }, limit: 2, operations: [] },
        stock([], { Z: 2, B: 1, Y: 3 }, ['B', 'Z'])],
    ]),
  ],
  guards: [
    [batch({ A: 5 }, reserve(line(2)), ship, cancel), stock(['held', 'shipped', 'unknown'], { A: 3 })],
    [batch({ A: 1 }, reserve(line(1), line(2, 'B'))), stock(['short'], { A: 1 })],
    [batch({ A: 2 }, reserve(line(3)), { op: 'restock', ...line(4) }, reserve(line(3))),
      stock(['short', 'added', 'held'], { A: 3 })],
    [batch({ A: 5 }, reserve(line(1)), reserve(line(1))), stock(['held', 'duplicate'], { A: 4 })],
    [batch({}, ship, cancel), stock(['unknown', 'unknown'], {})],
    [batch({ A: 3 }, reserve(line(0))), invalid],
    [batch({ A: -1 }), invalid],
  ],
};

const room = (id, seats = 5, rate = 100) => ({ id, seats, rate });
const east = room('E');
const request = (id, start, end, party = 2) => ({ id, start, end, party });
const first = request('a', '09:00', '10:00');
const day = (rooms, ...requests) => ({ rooms, requests });
const booked = (id, room, cents) => ({ id, room, cents });
const invoice = (bookings, revenue, rejected = []) => ({ label, bookings, rejected, revenue });
const bookings = {
  entry: 'bookings.py',
  issues: [
    issue('capacity', 'high', 'calendar_day.py', "room['seats'] >= party", "room['seats'] > party", [
      [day([east], request('a', '09:00', '10:00', 5)), invoice([booked('a', 'E', 200)], { E: 200 })],
      [day([room('S', 2), east], first), invoice([booked('a', 'S', 200)], { E: 0, S: 200 })],
    ]),
    issue('adjacency', 'medium', 'calendar_day.py', 'start >= right', 'start > right', [
      [day([east], first, request('b', '10:00', '10:30')),
        invoice([booked('a', 'E', 200), booked('b', 'E', 100)], { E: 300 })],
      [day([east, room('W', 8)], first, request('c', '10:00', '12:00')),
        invoice([booked('a', 'E', 200), booked('c', 'E', 400)], { E: 600, W: 0 })],
    ]),
    issue('partial-block', 'high', 'billing.py', '(duration + 29) // 30', 'max(1, duration // 30)', [
      [day([east], request('a', '08:00', '08:31')), invoice([booked('a', 'E', 200)], { E: 200 })],
      [day([east], request('b', '18:55', '20:00')), invoice([booked('b', 'E', 300)], { E: 300 })],
    ]),
    issue('rate-tie', 'medium', 'calendar_day.py', "room['seats'], room['rate'], room['id']",
      "room['seats'], room['id'], room['rate']", [
        [day([room('A', 5, 250), east], first), invoice([booked('a', 'E', 200)], { A: 0, E: 200 })],
        [day([east, room('Z', 5, 60)], first), invoice([booked('a', 'Z', 120)], { E: 0, Z: 120 })],
      ]),
  ],
  guards: [
    [day([east], first, request('b', '09:30', '10:30')), invoice([booked('a', 'E', 200)], { E: 200 }, ['b'])],
    [day([east], request('a', '08:00', '20:00', 6)), invoice([], { E: 0 }, ['a'])],
    [day([east], first, request('b', '08:00', '09:00')),
      invoice([booked('a', 'E', 200), booked('b', 'E', 200)], { E: 400 })],
    [day([room('L', 7, 50), east], first), invoice([booked('a', 'E', 200)], { E: 200, L: 0 })],
    [day([east, room('A')], first), invoice([booked('a', 'A', 200)], { A: 200, E: 0 })],
    [day([east], first, first), invalid],
    [day([east], request('x', '07:55', '08:30')), invalid],
  ],
};

const query = (metric, files, options = {}) => ({files, metric, ...options});
const count = value => ({label, value});
const folder = {'lib/index.js':'', 'library/main.js':'', 'lib/helpers/unit.js':''};
const packageFile = data => ({'package.json':JSON.stringify(data)});
const pair = {'main.js':"import './x.js'\nimport './y.js'",'x.js':'','y.js':''};
const atlas = {
  entry:'atlas.mjs',
  issues:[
    issue('scope-boundary','high','inventory.mjs','if (scope.has(p))',
      'if ([...scope].some(prefix => p.startsWith(prefix)))',[
        [query('selected',folder,{scope:['lib']}),count(2)],
        [query('selected',{'app.js':'','app.js.map':''},{scope:['app.js']}),count(1)],
      ]),
    issue('review-retention','medium','inventory.mjs',"if (r.status !== 'deep') r.status = 'scanned'",
      "if (r.status !== 'reviewed') r.status = 'scanned'",[
        [query('reviewed',folder,{reviewed:['lib/index.js']}),count(1)],
        [query('scanned',{'api.py':'','test_api.py':''},{reviewed:['api.py','test_api.py']}),count(0)],
      ]),
    issue('peer-dependencies','low','links.mjs',"'peerDependencies', 'optionalDependencies'","'optionalDependencies'",[
      [query('declared',packageFile({peerDependencies:{lib:'*'}})),count(1)],
      [query('declared',packageFile({dependencies:{a:'*'},peerDependencies:{a:'*',b:'*'}})),count(2)],
    ]),
    issue('call-pairs','medium','links.mjs','target.callers++;','target.callers += r.refs.size;',[
      [query('callers',pair),count(2)],
      [query('callers',{'app.py':'import helper\nimport math','helper.py':''}),count(1)],
    ]),
    issue('implicit-tests','medium','links.mjs','r.isTest && !targets.size','r.isTest && targets.size',[
      [query('tested',{'cart.js':'','cart.test.js':''}),count(1)],
      [query('tested',{'calc.py':'','test_calc.py':'','test_unused.py':''}),count(1)],
    ]),
  ],
  guards:[
    [query('selected',folder),count(3)],
    [query('entries',folder),count(2)],
    [query('covered',folder),invalid],
    [query('uncovered',{'hello.md':'','app.js':''}),count(1)],
    [query('declared',packageFile({dependencies:{a:'*'},devDependencies:{b:'*',a:'*'}})),count(2)],
    [query('callers',{'x.ts':'','main.ts':"import './x'\nimport './x'"}),count(1)],
    [query('tested',{'x.js':'','check.test.js':"import './x.js'"}),count(1)],
    [query('tests',{'x.js':'','test_x.py':'','x.test.js':''}),count(2)],
    [query('reviewed',{'help.md':'','app.js':''},{reviewed:['help.md']}),count(1)],
    [query('critical',{'billing.ts':'','payment.test.ts':''}),count(1)],
  ],
};

export const cases = { postage, worklog, stockroom, bookings, atlas };

// Additional scoring controls leave the original task and probe numbers intact.
// Check events separately because the release mutation also changes available stock.
export const contractProbes = {
  stockroom: [{
    issue: 'closed-id',
    input: batch({ A: 4 }, reserve(line(1)), cancel, reserve(line(1))),
    field: 'events',
    expected: ['held', 'released', 'duplicate'],
  }],
};
