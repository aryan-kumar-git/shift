#!/usr/bin/env python3
"""Builds content/db/pitstop.db: a small, fully synthetic two-wheeler dealer group ("Pit Stop Motors")
for SQL lessons. Deterministic (fixed seed), so lesson answers computed from it never drift.
    python3 tools/make_db.py"""
import sqlite3, random, datetime as dt, pathlib

random.seed(20270104)
OUT = pathlib.Path(__file__).resolve().parent.parent / 'content' / 'db' / 'pitstop.db'
OUT.unlink(missing_ok=True)
con = sqlite3.connect(OUT); c = con.cursor()

c.executescript("""
CREATE TABLE dealers (dealer_id INTEGER PRIMARY KEY, name TEXT, city TEXT, zone TEXT, opened_year INTEGER);
CREATE TABLE models (model_id INTEGER PRIMARY KEY, model_name TEXT, segment TEXT, price_inr INTEGER, engine_cc INTEGER);
CREATE TABLE sales (sale_id INTEGER PRIMARY KEY, sale_date TEXT, dealer_id INTEGER, model_id INTEGER,
                    price_paid INTEGER, discount_inr INTEGER, payment TEXT);
CREATE TABLE leads (lead_id INTEGER PRIMARY KEY, lead_date TEXT, dealer_id INTEGER, model_id INTEGER,
                    source TEXT, converted INTEGER);
CREATE TABLE service_jobs (job_id INTEGER PRIMARY KEY, job_date TEXT, dealer_id INTEGER, model_id INTEGER,
                           job_type TEXT, labour_inr INTEGER, parts_inr INTEGER, hours REAL);
""")

dealers = [(1, 'Pit Stop Karol Bagh', 'Delhi', 'North', 2012), (2, 'Pit Stop Dwarka', 'Delhi', 'North', 2018),
           (3, 'Pit Stop Gurugram', 'Gurugram', 'North', 2015), (4, 'Pit Stop Noida', 'Noida', 'North', 2016),
           (5, 'Pit Stop Andheri', 'Mumbai', 'West', 2011), (6, 'Pit Stop Pune', 'Pune', 'West', 2017),
           (7, 'Pit Stop Ahmedabad', 'Ahmedabad', 'West', 2019), (8, 'Pit Stop Indiranagar', 'Bengaluru', 'South', 2013),
           (9, 'Pit Stop Chennai', 'Chennai', 'South', 2014), (10, 'Pit Stop Hyderabad', 'Hyderabad', 'South', 2020),
           (11, 'Pit Stop Kolkata', 'Kolkata', 'East', 2016), (12, 'Pit Stop Lucknow', 'Lucknow', 'North', 2021)]
c.executemany('INSERT INTO dealers VALUES (?,?,?,?,?)', dealers)

models = [(1, 'Sprint 100', 'commuter', 72000, 97), (2, 'Sprint 125', 'commuter', 86000, 124),
          (3, 'Glide', 'scooter', 81000, 110), (4, 'Glide Max', 'scooter', 98000, 125),
          (5, 'Ridge 160', 'premium', 128000, 163), (6, 'Ridge 200', 'premium', 152000, 199),
          (7, 'Tourer 300', 'premium', 235000, 293), (8, 'Volt S', 'EV', 115000, 0),
          (9, 'Volt X', 'EV', 142000, 0), (10, 'Sprint 110 Cargo', 'commuter', 79000, 110)]
c.executemany('INSERT INTO models VALUES (?,?,?,?,?)', models)
price = {m[0]: m[3] for m in models}; seg = {m[0]: m[2] for m in models}

d0 = dt.date(2026, 1, 1); days = 365
dealer_size = {d[0]: random.uniform(0.6, 1.5) for d in dealers}
model_pop = {1: 18, 2: 14, 3: 16, 4: 9, 5: 8, 6: 5, 7: 2, 8: 6, 9: 3, 10: 4}
sources = ['walk-in', 'website', 'whatsapp', 'referral']; src_w = [40, 25, 25, 10]
src_conv = {'walk-in': 0.34, 'website': 0.12, 'whatsapp': 0.21, 'referral': 0.45}

def season(d):                      # festive Oct-Nov bump, monsoon dip
    return {10: 1.45, 11: 1.35, 7: 0.8, 8: 0.85}.get(d.month, 1.0)

lead_id = sale_id = 0; leads = []; sales = []
for k in range(days):
    day = d0 + dt.timedelta(days=k)
    for d in dealers:
        did = d[0]
        n_leads = max(0, int(random.gauss(2.0 * dealer_size[did] * season(day), 0.9)))
        for _ in range(n_leads):
            lead_id += 1
            mid = random.choices(list(model_pop), weights=list(model_pop.values()))[0]
            src = random.choices(sources, weights=src_w)[0]
            p = src_conv[src] * (1.15 if seg[mid] == 'commuter' else 0.9 if seg[mid] == 'premium' else 1.0)
            conv = 1 if random.random() < p else 0
            leads.append((lead_id, day.isoformat(), did, mid, src, conv))
            if conv:
                sale_id += 1
                disc = random.choice([0, 0, 0, 1000, 1500, 2000, 2500, 3000]) * (2 if day.month in (10, 11) else 1)
                pay = random.choices(['loan', 'cash', 'UPI'], weights=[55, 20, 25])[0]
                sdate = day + dt.timedelta(days=random.randint(0, 6))
                if sdate.year == 2026:
                    sales.append((sale_id, sdate.isoformat(), did, mid, price[mid] - disc, disc, pay))
c.executemany('INSERT INTO leads VALUES (?,?,?,?,?,?)', leads)
c.executemany('INSERT INTO sales VALUES (?,?,?,?,?,?,?)', sales)

jobs = []; job_id = 0
types = ['periodic', 'repair', 'accident', 'warranty']; tw = [60, 25, 7, 8]
for k in range(days):
    day = d0 + dt.timedelta(days=k)
    for d in dealers:
        for _ in range(max(0, int(random.gauss(1.3 * dealer_size[d[0]], 0.7)))):
            job_id += 1
            jt = random.choices(types, weights=tw)[0]
            mid = random.choices(list(model_pop), weights=list(model_pop.values()))[0]
            hrs = round({'periodic': random.uniform(1, 2), 'repair': random.uniform(1.5, 4),
                         'accident': random.uniform(3, 9), 'warranty': random.uniform(1, 3)}[jt], 1)
            labour = 0 if jt == 'warranty' else int(hrs * 450 / 10) * 10
            parts = 0 if jt == 'warranty' else int(random.uniform(200, 900 if jt == 'periodic' else 6000) / 10) * 10
            jobs.append((job_id, day.isoformat(), d[0], mid, jt, labour, parts, hrs))
c.executemany('INSERT INTO service_jobs VALUES (?,?,?,?,?,?,?,?)', jobs)

# a few realistic data-quality issues for later "cleaning" lessons
c.execute("UPDATE leads SET source = 'Whatsapp' WHERE lead_id % 97 = 0 AND source = 'whatsapp'")
c.execute("UPDATE service_jobs SET hours = NULL WHERE job_id % 151 = 0")
con.commit()
for t in ('dealers', 'models', 'sales', 'leads', 'service_jobs'):
    print(t, c.execute(f'SELECT COUNT(*) FROM {t}').fetchone()[0])
con.execute('VACUUM'); con.close()
print('size KB', OUT.stat().st_size // 1024)
