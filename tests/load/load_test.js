import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = __ENV.TWIGGY_BASE_URL || 'http://127.0.0.1:8080';

export const options = {
  stages: [
    { duration: '10s', target: 10 },
    { duration: '20s', target: 30 },
    { duration: '10s', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<200', 'p(99)<500'],
  },
};

export function setup() {
  const res = http.post(
    `${BASE_URL}/api/eval/token`,
    JSON.stringify({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 }),
    { headers: { 'Content-Type': 'application/json' } }
  );
  check(res, { 'eval token created': (r) => r.status === 201 });
  return { token: res.json('token') };
}

export default function (data) {
  const headers = { Authorization: `Bearer ${data.token}` };

  const health = http.get(`${BASE_URL}/health`);
  check(health, { 'health 200': (r) => r.status === 200 });

  const restaurants = http.get(`${BASE_URL}/api/restaurants?city=Bengaluru&open_only=true&limit=20`, { headers });
  check(restaurants, { 'restaurants 200': (r) => r.status === 200 });

  const menu = http.get(`${BASE_URL}/api/restaurants/R001/menu?safe_only=true`, { headers });
  check(menu, { 'menu 200': (r) => r.status === 200 });

  sleep(0.1);
}
