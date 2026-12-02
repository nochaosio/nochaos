// Browses owners, opens an owner (gateway aggregates customers + visits), lists vets,
// registers owners and pets, books visits, and asks for missing owners (404s).
import http from 'k6/http';
import { sleep } from 'k6';
export const options = { vus: 15, duration: '2h' };
const B = 'http://api-gateway:8080';
const J = { headers: { 'Content-Type': 'application/json' } };
export default function () {
  const res = http.get(`${B}/api/customer/owners`);
  if (res.status !== 200) { sleep(2); return; } // gateway still starting
  const owners = res.json() || [];
  const o = owners.length ? owners[Math.floor(Math.random() * owners.length)] : { id: 1 };
  http.get(`${B}/api/gateway/owners/${o.id}`);
  http.get(`${B}/api/vet/vets`);
  http.get(`${B}/api/customer/petTypes`);
  if (Math.random() < 0.2) {
    const r = http.post(`${B}/api/customer/owners`, JSON.stringify({ firstName: 'Load', lastName: `K6${__VU}`, address: '1 Test St', city: 'Recife', telephone: '8199990000' }), J);
    const id = r.status === 201 ? r.json('id') : null; // 201 with the new owner
    if (id) {
      const p = http.post(`${B}/api/customer/owners/${id}/pets`, JSON.stringify({ name: `pet${__ITER}`, birthDate: '2020-01-01', typeId: 2 }), J);
      const pid = p.status === 201 ? p.json('id') : null;
      if (pid) http.post(`${B}/api/visit/owners/${id}/pets/${pid}/visits`, JSON.stringify({ date: '2026-10-29', description: 'checkup' }), J);
    }
  }
  if (Math.random() < 0.05) http.get(`${B}/api/customer/owners/999999`);
  sleep(0.5 + Math.random());
}
