/**
 * Curated decision rules for the seeded organizations.
 *
 * ---------------------------------------------------------------------------
 * WHY THESE ARE CHECKED IN
 * ---------------------------------------------------------------------------
 * In normal operation these rules are produced by the ingest-time LLM
 * extraction pass (src/lib/ingest/service.ts -> extractAndStoreRules), which
 * reads the uploaded PDF and emits exactly this JSON shape.
 *
 * They are also committed here so that:
 *   1. `npm run setup` produces a fully working demo with NO API key, and
 *   2. the test suite can assert decision behaviour against a fixed rule set
 *      rather than whatever a model happened to emit that run.
 *
 * `npm run seed` uses these by default. Pass `--extract-rules` to run the real
 * LLM extraction instead and compare the two.
 *
 * Every rule traces back to a specific page of a specific sample PDF.
 */

export interface SeedCondition {
  fact: string;
  op:
    | "eq" | "neq" | "gte" | "gt" | "lte" | "lt"
    | "in" | "not_in" | "is_true" | "is_false" | "between";
  value?: string | number | boolean | Array<string | number>;
  label: string;
}

export interface SeedRule {
  documentFilename: string;
  name: string;
  category: string;
  decisionType: "boolean" | "score" | "choice";
  combinator: "all" | "any" | "atLeast";
  threshold?: number;
  conditions: SeedCondition[];
  sourcePage: number;
  sourceQuote: string;
  weight?: number;
}

// =============================================================================
// Northfield University
// =============================================================================

const NORTHFIELD_RULES: SeedRule[] = [
  // ---- Merit scholarship (Scholarship_Rules.pdf, page 2) -------------------
  {
    documentFilename: "Scholarship_Rules.pdf",
    name: "Merit — minimum cumulative GPA 3.5",
    category: "merit_scholarship",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      { fact: "gpa", op: "gte", value: 3.5, label: "Cumulative GPA of at least 3.5" },
    ],
    sourcePage: 2,
    sourceQuote: "a cumulative GPA of at least 3.5;",
    weight: 1.5,
  },
  {
    documentFilename: "Scholarship_Rules.pdf",
    name: "Merit — second year of study or later",
    category: "merit_scholarship",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      {
        fact: "year_of_study",
        op: "gte",
        value: 2,
        label: "Entering the second year of study or later",
      },
    ],
    sourcePage: 2,
    sourceQuote:
      "First-year students are not eligible for the Merit Scholarship because no cumulative GPA has yet been established.",
    weight: 1.5,
  },
  {
    documentFilename: "Scholarship_Rules.pdf",
    name: "Merit — minimum 24 credits completed",
    category: "merit_scholarship",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      {
        fact: "credits_completed",
        op: "gte",
        value: 24,
        label: "At least 24 credits completed at Northfield",
      },
    ],
    sourcePage: 2,
    sourceQuote: "have completed a minimum of 24 credits at Northfield University;",
  },
  {
    documentFilename: "Scholarship_Rules.pdf",
    name: "Merit — full-time enrolment required",
    category: "merit_scholarship",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      { fact: "is_full_time", op: "is_true", label: "Enrolled full-time for the full academic year" },
    ],
    sourcePage: 2,
    sourceQuote: "be enrolled full-time for the full academic year;",
  },
  {
    documentFilename: "Scholarship_Rules.pdf",
    name: "Merit — no existing sports scholarship",
    category: "merit_scholarship",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      {
        fact: "has_sports_scholarship",
        op: "is_false",
        label: "Holds no existing sports scholarship",
      },
    ],
    sourcePage: 2,
    sourceQuote:
      "The Merit Scholarship may not be combined with a sports scholarship.",
    weight: 2,
  },
  {
    documentFilename: "Scholarship_Rules.pdf",
    name: "Merit — no active disciplinary record",
    category: "merit_scholarship",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      {
        fact: "has_disciplinary_record",
        op: "is_false",
        label: "No active disciplinary record",
      },
    ],
    sourcePage: 2,
    sourceQuote: "have no active disciplinary record.",
  },

  // ---- Sports scholarship (page 3) ----------------------------------------
  {
    documentFilename: "Scholarship_Rules.pdf",
    name: "Sports — minimum cumulative GPA 2.8",
    category: "sports_scholarship",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      { fact: "gpa", op: "gte", value: 2.8, label: "Cumulative GPA of at least 2.8" },
    ],
    sourcePage: 3,
    sourceQuote: "a cumulative GPA of at least 2.8;",
  },
  {
    documentFilename: "Scholarship_Rules.pdf",
    name: "Sports — athletics nomination required",
    category: "sports_scholarship",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      {
        fact: "has_athletics_nomination",
        op: "is_true",
        label: "Nominated by the Director of Athletics",
      },
    ],
    sourcePage: 3,
    sourceQuote: "be nominated by the Director of Athletics;",
  },
  {
    documentFilename: "Scholarship_Rules.pdf",
    name: "Sports — full-time enrolment required",
    category: "sports_scholarship",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      { fact: "is_full_time", op: "is_true", label: "Enrolled full-time for the full academic year" },
    ],
    sourcePage: 3,
    sourceQuote: "be enrolled full-time for the full academic year;",
  },
  {
    documentFilename: "Scholarship_Rules.pdf",
    name: "Sports — no existing merit scholarship",
    category: "sports_scholarship",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      {
        fact: "has_merit_scholarship",
        op: "is_false",
        label: "Holds no existing merit scholarship",
      },
    ],
    sourcePage: 3,
    sourceQuote: "hold no existing merit scholarship.",
  },

  // ---- Entrance award (page 4) --------------------------------------------
  {
    documentFilename: "Scholarship_Rules.pdf",
    name: "Entrance award — first year only",
    category: "entrance_award",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      { fact: "year_of_study", op: "eq", value: 1, label: "Entering the first year of study" },
    ],
    sourcePage: 4,
    sourceQuote: "be entering the first year of study;",
  },
  {
    documentFilename: "Scholarship_Rules.pdf",
    name: "Entrance award — school leaving average 85%",
    category: "entrance_award",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      {
        fact: "school_leaving_average",
        op: "gte",
        value: 85,
        label: "Secondary school leaving average of at least 85 per cent",
      },
    ],
    sourcePage: 4,
    sourceQuote:
      "have achieved a secondary school leaving average of at least 85 per cent.",
  },
  {
    documentFilename: "Scholarship_Rules.pdf",
    name: "Entrance award — full-time enrolment required",
    category: "entrance_award",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      { fact: "is_full_time", op: "is_true", label: "Enrolled full-time" },
    ],
    sourcePage: 4,
    sourceQuote: "be enrolled full-time;",
  },

  // ---- Hardship bursary (page 5) ------------------------------------------
  {
    documentFilename: "Scholarship_Rules.pdf",
    name: "Hardship bursary — minimum cumulative GPA 2.0",
    category: "hardship_bursary",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      { fact: "gpa", op: "gte", value: 2.0, label: "Cumulative GPA of at least 2.0" },
    ],
    sourcePage: 5,
    sourceQuote: "a cumulative GPA of at least 2.0;",
  },
  {
    documentFilename: "Scholarship_Rules.pdf",
    name: "Hardship bursary — household income below 35,000",
    category: "hardship_bursary",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      {
        fact: "household_income",
        op: "lt",
        value: 35000,
        label: "Assessed annual household income below 35,000",
      },
    ],
    sourcePage: 5,
    sourceQuote: "an assessed annual household income below 35,000;",
  },

  // ---- Placement programme (Student_Services_Guide.pdf, page 5) -----------
  {
    documentFilename: "Student_Services_Guide.pdf",
    name: "Placement programme — third year or later",
    category: "placement_programme",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      { fact: "year_of_study", op: "gte", value: 3, label: "In the third year of study or later" },
    ],
    sourcePage: 5,
    sourceQuote:
      "Students in the third year or later may apply for the Placement Programme",
  },
  {
    documentFilename: "Student_Services_Guide.pdf",
    name: "Placement programme — minimum cumulative GPA 3.0",
    category: "placement_programme",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      { fact: "gpa", op: "gte", value: 3.0, label: "Cumulative GPA of at least 3.0" },
      {
        fact: "has_disciplinary_record",
        op: "is_false",
        label: "No active disciplinary record",
      },
    ],
    sourcePage: 5,
    sourceQuote:
      "which requires a cumulative GPA of at least 3.0 and no active disciplinary record.",
  },

  // ---- Overload registration (Academic_Policies.pdf, page 1) --------------
  {
    documentFilename: "Academic_Policies.pdf",
    name: "Credit overload — GPA 3.3 and dean approval",
    category: "credit_overload",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      { fact: "gpa", op: "gte", value: 3.3, label: "Cumulative GPA of at least 3.3" },
      {
        fact: "has_dean_approval",
        op: "is_true",
        label: "Written approval from the Dean of the faculty",
      },
    ],
    sourcePage: 1,
    sourceQuote:
      "Registration above 18 credits requires written approval from the Dean of the faculty and a cumulative GPA of at least 3.3.",
  },

  // ---- Exam eligibility (Academic_Policies.pdf, page 4) -------------------
  {
    documentFilename: "Academic_Policies.pdf",
    name: "Final exam eligibility — 75% attendance",
    category: "exam_eligibility",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      {
        fact: "attendance_percent",
        op: "gte",
        value: 75,
        label: "Attendance of at least 75 per cent of scheduled sessions",
      },
    ],
    sourcePage: 4,
    sourceQuote:
      "Attendance of at least 75 per cent of scheduled sessions is required to be eligible to sit the final examination in any course.",
  },
];

// =============================================================================
// Harborline Logistics
// =============================================================================

const HARBORLINE_RULES: SeedRule[] = [
  // ---- Free shipping (Shipping_Policy.pdf, page 2) ------------------------
  {
    documentFilename: "Shipping_Policy.pdf",
    name: "Free shipping — order value 75 or more",
    category: "free_shipping",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      { fact: "order_value", op: "gte", value: 75, label: "Order value of 75.00 or more" },
    ],
    sourcePage: 2,
    sourceQuote:
      "Free Standard shipping applies to domestic orders with a value of 75.00 or more.",
  },
  {
    documentFilename: "Shipping_Policy.pdf",
    name: "Free shipping — domestic Standard service only",
    category: "free_shipping",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      {
        fact: "is_international_shipment",
        op: "is_false",
        label: "Domestic shipment (free shipping excludes international)",
      },
      {
        fact: "is_hazardous",
        op: "is_false",
        label: "Not classified as hazardous goods",
      },
    ],
    sourcePage: 2,
    sourceQuote:
      "Free shipping does not apply to Express or Same-Day service, to international shipments, or to hazardous goods.",
  },

  // ---- Same-day eligibility (page 1) --------------------------------------
  {
    documentFilename: "Shipping_Policy.pdf",
    name: "Same-Day — within 40 km, under 10 kg, before 11:00",
    category: "same_day_delivery",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      {
        fact: "distance_from_depot_km",
        op: "lte",
        value: 40,
        label: "Within a 40 km radius of a Harborline depot",
      },
      {
        fact: "shipment_weight_kg",
        op: "lte",
        value: 10,
        label: "Shipment weight of 10 kg or less",
      },
      {
        fact: "ordered_before_11am",
        op: "is_true",
        label: "Order placed before 11:00 local time",
      },
    ],
    sourcePage: 1,
    sourceQuote:
      "Same-Day delivery is available only within a 40 km radius of a Harborline depot, for shipments up to 10 kg, and only for orders placed before 11:00 local time.",
  },

  // ---- Express eligibility (page 1) ---------------------------------------
  {
    documentFilename: "Shipping_Policy.pdf",
    name: "Express — maximum 20 kg, non-hazardous",
    category: "express_delivery",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      {
        fact: "shipment_weight_kg",
        op: "lte",
        value: 20,
        label: "Shipment weight of 20 kg or less",
      },
      { fact: "is_hazardous", op: "is_false", label: "Not classified as hazardous goods" },
    ],
    sourcePage: 1,
    sourceQuote: "Express delivery is 1 to 2 business days domestically and is available for shipments up to 20 kg.",
  },

  // ---- Return eligibility (Returns_And_Claims.pdf, page 2) ---------------
  {
    documentFilename: "Returns_And_Claims.pdf",
    name: "Return — requested within 30 days of delivery",
    category: "return_eligibility",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      {
        fact: "days_since_delivery",
        op: "lte",
        value: 30,
        label: "Return requested within 30 days of delivery",
      },
    ],
    sourcePage: 2,
    sourceQuote: "the return is requested within 30 days of delivery;",
    weight: 1.5,
  },
  {
    documentFilename: "Returns_And_Claims.pdf",
    name: "Return — unused and in original packaging",
    category: "return_eligibility",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      {
        fact: "has_original_packaging",
        op: "is_true",
        label: "Goods unused and in their original packaging",
      },
    ],
    sourcePage: 2,
    sourceQuote: "the goods are unused and in their original packaging;",
  },
  {
    documentFilename: "Returns_And_Claims.pdf",
    name: "Return — minimum order value 15",
    category: "return_eligibility",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      { fact: "order_value", op: "gte", value: 15, label: "Order value of 15.00 or more" },
    ],
    sourcePage: 2,
    sourceQuote: "the order value is 15.00 or more;",
  },
  {
    documentFilename: "Returns_And_Claims.pdf",
    name: "Return — not a non-returnable item",
    category: "return_eligibility",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      {
        fact: "is_hazardous",
        op: "is_false",
        label: "Not a hazardous good (hazardous goods are never returnable)",
      },
      {
        fact: "is_perishable",
        op: "is_false",
        label: "Not a perishable good",
      },
    ],
    sourcePage: 3,
    sourceQuote:
      "The following are not returnable under any circumstances: perishable goods, made-to-order items, opened consumables, gift cards, and hazardous goods.",
  },

  // ---- Damage claim (page 4) ----------------------------------------------
  {
    documentFilename: "Returns_And_Claims.pdf",
    name: "Visible damage claim — within 7 days",
    category: "damage_claim",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      {
        fact: "days_since_delivery",
        op: "lte",
        value: 7,
        label: "Visible-damage claim raised within 7 calendar days of delivery",
      },
      { fact: "is_damaged", op: "is_true", label: "Shipment arrived damaged" },
    ],
    sourcePage: 4,
    sourceQuote:
      "A claim for visible damage must be raised within 7 calendar days of delivery and must include photographs of the packaging and the contents.",
    weight: 1.5,
  },
  {
    documentFilename: "Returns_And_Claims.pdf",
    name: "Concealed damage claim — within 14 days",
    category: "concealed_damage_claim",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      {
        fact: "days_since_delivery",
        op: "lte",
        value: 14,
        label: "Concealed-damage claim raised within 14 calendar days of delivery",
      },
      { fact: "is_damaged", op: "is_true", label: "Shipment arrived damaged" },
    ],
    sourcePage: 4,
    sourceQuote:
      "A claim for concealed damage must be raised within 14 calendar days of delivery.",
  },

  // ---- Travel: accommodation caps (Employee_Travel_Policy.pdf, page 3) ---
  {
    documentFilename: "Employee_Travel_Policy.pdf",
    name: "Accommodation cap — domestic, trip of 7 nights or fewer",
    category: "accommodation_cap",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      {
        fact: "is_international_trip",
        op: "is_false",
        label: "Domestic trip",
      },
      {
        fact: "trip_duration_nights",
        op: "lte",
        value: 7,
        label: "Trip of 7 nights or fewer",
      },
      {
        fact: "nightly_rate",
        op: "lte",
        value: 180,
        label: "Nightly rate at or below the 180.00 domestic cap",
      },
    ],
    sourcePage: 3,
    sourceQuote:
      "The nightly accommodation cap is 180.00 domestically and 240.00 internationally, inclusive of taxes.",
  },
  {
    documentFilename: "Employee_Travel_Policy.pdf",
    name: "Accommodation cap — international, trip over 7 nights",
    category: "accommodation_cap",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      { fact: "is_international_trip", op: "is_true", label: "International trip" },
      {
        fact: "trip_duration_nights",
        op: "gt",
        value: 7,
        label: "Trip longer than 7 nights (reduced cap applies)",
      },
      {
        fact: "nightly_rate",
        op: "lte",
        value: 190,
        label: "Nightly rate at or below the reduced 190.00 international cap",
      },
    ],
    sourcePage: 3,
    sourceQuote:
      "Where a trip exceeds 7 nights, the traveller should use serviced accommodation and the nightly cap is reduced to 140.00 domestically and 190.00 internationally.",
  },

  // ---- Travel: business class (page 2) -----------------------------------
  {
    documentFilename: "Employee_Travel_Policy.pdf",
    name: "Business class — flight over 9 hours and working on arrival",
    category: "business_class_travel",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      {
        fact: "flight_hours",
        op: "gt",
        value: 9,
        label: "Scheduled flight time exceeds 9 hours",
      },
      {
        fact: "works_on_arrival_day",
        op: "is_true",
        label: "Traveller is required to work on the day of arrival",
      },
      {
        fact: "has_director_approval",
        op: "is_true",
        label: "Director approval obtained",
      },
    ],
    sourcePage: 2,
    sourceQuote:
      "Business class may be booked only where the scheduled flight time exceeds 9 hours and the traveller is required to work on the day of arrival.",
  },
  {
    documentFilename: "Employee_Travel_Policy.pdf",
    name: "Premium economy — flight over 6 hours",
    category: "premium_economy_travel",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      {
        fact: "flight_hours",
        op: "gt",
        value: 6,
        label: "Scheduled flight time exceeds 6 hours",
      },
    ],
    sourcePage: 2,
    sourceQuote:
      "Premium economy may be booked where the scheduled flight time exceeds 6 hours.",
  },

  // ---- Travel: expense claim window (page 6) -----------------------------
  {
    documentFilename: "Employee_Travel_Policy.pdf",
    name: "Expense claim — submitted within 30 days",
    category: "expense_claim",
    decisionType: "boolean",
    combinator: "all",
    conditions: [
      {
        fact: "days_since_trip_end",
        op: "lte",
        value: 30,
        label: "Claim submitted within 30 days of the end of the trip",
      },
    ],
    sourcePage: 6,
    sourceQuote: "Expense claims must be submitted within 30 days of the end of the trip.",
  },

  // ---- Travel: approval (page 1) -----------------------------------------
  {
    documentFilename: "Employee_Travel_Policy.pdf",
    name: "Travel approval — director sign-off above 2,000 or international",
    category: "travel_approval",
    decisionType: "boolean",
    combinator: "any",
    conditions: [
      {
        fact: "trip_cost",
        op: "lte",
        value: 2000,
        label: "Estimated cost at or below 2,000.00 (manager approval suffices)",
      },
      {
        fact: "has_director_approval",
        op: "is_true",
        label: "Director approval obtained",
      },
    ],
    sourcePage: 1,
    sourceQuote:
      "Travel with a total estimated cost above 2,000.00, and all international travel, additionally requires approval from a department director.",
  },
];

export const SEED_RULES: Record<string, SeedRule[]> = {
  northfield: NORTHFIELD_RULES,
  harborline: HARBORLINE_RULES,
};
