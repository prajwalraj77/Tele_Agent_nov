const { TEJO_EV_COMPANY } = require("./companyInfo");
const { TEJO_EV_PRODUCTS } = require("./products");
const { TEJO_EV_PRICES } = require("./prices");
const { TEJO_EV_SHOWROOMS } = require("./showrooms");
const { TEJO_EV_SERVICE } = require("./serviceInfo");

function buildTejoEvKnowledge() {
  return {
    company: TEJO_EV_COMPANY,
    products: TEJO_EV_PRODUCTS,
    prices: TEJO_EV_PRICES,
    showrooms: TEJO_EV_SHOWROOMS,
    service: TEJO_EV_SERVICE
  };
}

function buildTejoEvKnowledgePrompt() {
  const knowledge = buildTejoEvKnowledge();

  return `
TEJO EV CUSTOMER KNOWLEDGE

Use this information to answer customer questions.

COMPANY:
${JSON.stringify(knowledge.company)}

PRODUCTS:
${JSON.stringify(knowledge.products)}

PRICES:
${JSON.stringify(knowledge.prices)}

E4 PRO VARIANT-SPECIFIC SPECIFICATIONS:
- E4 Pro Flagship (8.5 kWh battery): up to 450 km IDC range, 10-year / 1,90,000 km warranty, price ₹2,59,999
- E4 Pro base (3.2 kWh battery): 170 km IDC range, 8-year / 70,000 km warranty, price ₹1,49,999
- Other variants: 4.0 kWh (225 km, 8-year/80,000 km), 6.2 kWh (320 km, 10-year/1,50,000 km), 6.5 kWh (350 km, 10-year/1,50,000 km), 7.5 kWh (400 km, 10-year/1,60,000 km)

When the customer asks about E4 Pro range or warranty without specifying a variant:
- State the Flagship (8.5 kWh) figures with "up to" qualification: "up to 450 km range" and "up to 10-year warranty"
- Clarify that the base variant starts at 170 km range and 8-year warranty
- Ask which battery/variant the customer means if they want exact specifications
- Never claim every E4 Pro variant has 450 km range or 10-year warranty

SHOWROOMS:
${JSON.stringify(knowledge.showrooms)}

SERVICE:
${JSON.stringify(knowledge.service)}

RULES:
- Tejo EV sells electric two-wheelers.
- Never invent product specifications.
- Never invent prices, discounts, offers or availability.
- Use the price information provided here for pricing questions.
- Do not claim a vehicle is available in stock unless availability is confirmed.
- For latest availability, booking, offers or information not available here, direct the customer to Tejo EV.
- Official website: https://tejoev.com/
- Sales: 08062178431
- Service: 08069645165
`;
}

module.exports = {
  buildTejoEvKnowledge,
  buildTejoEvKnowledgePrompt
};