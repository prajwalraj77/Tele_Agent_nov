'use strict';

const { test, describe } = require('node:test');
const assert = require('assert');
const {
  TEJO_EV_PRICES,
} = require('../services/tejoEv/prices');
const {
  TEJO_EV_PRODUCTS,
} = require('../services/tejoEv/products');
const {
  buildTejoEvKnowledgePrompt,
} = require('../services/tejoEv/knowledge');

describe('Tejo EV Product Knowledge Accuracy', () => {
  const e4Pro = TEJO_EV_PRICES.E4Pro;
  const e4ProProduct = TEJO_EV_PRODUCTS.E4Pro;

  describe('E4 Pro variant specifications match the catalogue', () => {
    test('Base E4 Pro (3.2 kWh) has base specs, not Flagship specs', () => {
      const base = e4Pro.variants[0];
      assert.strictEqual(base.battery, '3.2 kWh LFP');
      assert.strictEqual(base.range, '170 km');
      assert.strictEqual(base.warranty, '8 Years or 70,000 km');
      assert.strictEqual(base.sellingPrice, 149999);
      // Base must NOT have Flagship specs
      assert.notStrictEqual(base.range, '450 km');
      assert.notStrictEqual(base.warranty, '10 Years or 1,90,000 km');
      assert.notStrictEqual(base.sellingPrice, 259999);
    });

    test('Flagship E4 Pro (8.5 kWh) has Flagship-specific specs', () => {
      const flagship = e4Pro.variants[e4Pro.variants.length - 1];
      assert.strictEqual(flagship.edition, 'Flagship');
      assert.strictEqual(flagship.battery, '8.5 kWh LFP');
      assert.strictEqual(flagship.range, '450 km');
      assert.strictEqual(flagship.warranty, '10 Years or 1,90,000 km');
      assert.strictEqual(flagship.sellingPrice, 259999);
    });

    test('All E4 Pro variants have distinct, correct specs', () => {
      const expected = [
        { battery: '3.2 kWh LFP', range: '170 km', warranty: '8 Years or 70,000 km', price: 149999 },
        { battery: '4.0 kWh LFP', range: '225 km', warranty: '8 Years or 80,000 km', price: 164999 },
        { battery: '6.2 kWh LFP', range: '320 km', warranty: '10 Years or 1,50,000 km', price: 179999 },
        { battery: '6.5 kWh LFP', range: '350 km', warranty: '10 Years or 1,50,000 km', price: 199999 },
        { battery: '7.5 kWh LFP', range: '400 km', warranty: '10 Years or 1,60,000 km', price: 239999 },
        { battery: '8.5 kWh LFP', range: '450 km', warranty: '10 Years or 1,90,000 km', price: 259999 },
      ];
      assert.strictEqual(e4Pro.variants.length, expected.length);
      e4Pro.variants.forEach((v, i) => {
        assert.strictEqual(v.battery, expected[i].battery);
        assert.strictEqual(v.range, expected[i].range);
        assert.strictEqual(v.warranty, expected[i].warranty);
        assert.strictEqual(v.sellingPrice, expected[i].price);
      });
    });
  });

  describe('E4 Pro product metadata', () => {
    test('E4 Pro product range reflects variant span, not a universal claim', () => {
      assert.strictEqual(e4ProProduct.range, '170–450 km IDC');
      assert.strictEqual(e4ProProduct.battery, '3.2–8.5 kWh LFP');
      // Product-level range is a span (170-450), not a universal 450 km claim
      assert.notStrictEqual(e4ProProduct.range, '450 km IDC');
    });

    test('E4 Pro product does not claim universal 450 km or 10-year warranty', () => {
      const productStr = JSON.stringify(e4ProProduct);
      // Product metadata should not claim every variant has Flagship specs
      assert.ok(productStr.includes('170–450'), 'Product should show range span, not single value');
    });
  });

  describe('Knowledge prompt qualifies variant-specific claims', () => {
    const prompt = buildTejoEvKnowledgePrompt();

    test('Prompt states base E4 Pro specs (170 km, 8-year warranty)', () => {
      assert.ok(prompt.includes('170 km'), 'Prompt should mention base range');
      assert.ok(prompt.includes('8-year / 70,000 km'), 'Prompt should mention base warranty');
    });

    test('Prompt states Flagship specs qualified as Flagship-specific', () => {
      assert.ok(prompt.includes('E4 Pro Flagship (8.5 kWh battery)'), 'Prompt should qualify Flagship as 8.5 kWh');
      assert.ok(prompt.includes('up to 450 km IDC range'), 'Prompt should qualify range as "up to"');
      assert.ok(prompt.includes('10-year / 1,90,000 km warranty'), 'Prompt should mention Flagship warranty');
    });

    test('Prompt explicitly warns against universal Flagship claims', () => {
      assert.ok(
        prompt.includes('Never claim every E4 Pro variant has 450 km range or 10-year warranty'),
        'Prompt should explicitly prohibit universal Flagship claims',
      );
    });

    test('Prompt instructs to qualify range/warranty when variant unspecified', () => {
      assert.ok(
        prompt.includes('State the Flagship (8.5 kWh) figures with "up to" qualification'),
        'Prompt should instruct "up to" qualification for unspecified variants',
      );
      assert.ok(
        prompt.includes('Ask which battery/variant the customer means if they want exact specifications'),
        'Prompt should instruct asking for variant clarification',
      );
    });
  });

  describe('No unsupported specifications are invented', () => {
    test('E4 Pro variants only use known battery sizes from the catalogue', () => {
      const knownBatteries = [
        '3.2 kWh LFP', '4.0 kWh LFP', '6.2 kWh LFP', '6.5 kWh LFP',
        '7.5 kWh LFP', '8.5 kWh LFP',
      ];
      e4Pro.variants.forEach((v) => {
        assert.ok(
          knownBatteries.includes(v.battery),
          `Battery ${v.battery} should be a known catalogue value`,
        );
      });
    });

    test('No E4 Pro variant claims a range outside the 170-450 km span', () => {
      const ranges = e4Pro.variants.map(v => parseInt(v.range, 10));
      ranges.forEach((r) => {
        assert.ok(r >= 170 && r <= 450, `Range ${r} km should be within 170-450 km span`);
      });
    });

    test('No E4 Pro variant has a price outside the catalogue range', () => {
      const prices = e4Pro.variants.map(v => v.sellingPrice);
      prices.forEach((p) => {
        assert.ok(p >= 149999 && p <= 259999, `Price ₹${p} should be within ₹1,49,999-₹2,59,999`);
      });
    });
  });
});
