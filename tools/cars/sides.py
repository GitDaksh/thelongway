"""adds side outlines (for the car cards) to cars.json without exporting the meshes again"""
import json, sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from fleet11 import ALL; import coupe
p = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../public/data/cars/cars.json'); J = json.load(open(p))
for k, m in J['cars'].items():
    s = ALL.get(k) or coupe.SPEC; r = s['rings']; c = s['cabin']; m['side'] = dict(top=[[round(q[0], 3), round(q[1], 3)] for q in r], bot=[[round(q[0], 3), round(q[5], 3)] for q in r], cab=[[round(q[0], 3), round(q[1], 3)] for q in c], win=[[round(float(a), 3), round(float(b), 3)] for a, b in s['win']])
    for a, b in (('kind', 'kind'), ('text', 'text'), ('cost', 'cost'), ('order', 'order'), ('snd', 'snd'), ('sim', 'def'), ('name', 'name')): m[a] = s.get(b, m.get(a))
    m['sim'] = m['sim'] or {}
json.dump(J, open(p, 'w'), separators=(',', ':')); print({k: (v['name'], v['order'], v['cost']) for k, v in J['cars'].items()})
