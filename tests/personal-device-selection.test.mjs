import test from 'node:test';
import assert from 'node:assert/strict';
import { orderAvailableDevices } from '../artifacts/market-compass/src/lib/personalDeviceRoster.ts';

test('automatic selection uses fresh approved session timings', () => {
  const hosts=['https://first.example.ts.net','https://second.example.ts.net'];
  const samples=hosts.map((origin,i)=>({origin,ready:true,elapsedMs:i ? 100 : 600,observedAt:1000}));
  assert.deepEqual(orderAvailableDevices(hosts,samples,1000),hosts.toReversed());
  assert.deepEqual(orderAvailableDevices(hosts,samples,200000),hosts);
  assert.deepEqual(orderAvailableDevices(hosts,[samples[0],{...samples[1],ready:false}],1000),hosts);
  assert.deepEqual(orderAvailableDevices(hosts,[samples[0],{...samples[1],elapsedMs:550}],1000),hosts);
  assert.deepEqual(orderAvailableDevices(hosts,[samples[0],{...samples[1],origin:'https://other.example.ts.net'}],1000),hosts);
});
