/**
 * Source text for the generated sample PDFs.
 *
 * Two organizations in different domains, so cross-tenant leakage is obvious
 * when it happens: a university's scholarship rules and a logistics company's
 * shipping policies share almost no vocabulary.
 *
 * The content is written to exercise the decision layer specifically:
 * numeric thresholds, mutually exclusive awards, multi-condition eligibility,
 * tiered categories, and procedural steps.
 */

export interface SamplePage {
  heading: string;
  body: string[];
}

export interface SampleDocument {
  filename: string;
  title: string;
  pages: SamplePage[];
}

export interface SampleOrganization {
  key: string;
  name: string;
  email: string;
  password: string;
  greeting: string;
  blurb: string;
  documents: SampleDocument[];
  sampleQuestions: string[];
}

// =============================================================================
// Organization A — Northfield University
// =============================================================================

const SCHOLARSHIP_RULES: SampleDocument = {
  filename: "Scholarship_Rules.pdf",
  title: "Northfield University — Scholarship Rules 2026",
  pages: [
    {
      heading: "SECTION 1. SCOPE AND DEFINITIONS",
      body: [
        "These rules govern all undergraduate scholarships awarded by Northfield University for the 2026 academic year. They apply to every applicant regardless of programme or faculty.",
        "In these rules, \"cumulative GPA\" means the grade point average across all completed semesters, on a 4.0 scale. \"Year of study\" means the academic year the student will enter in September 2026.",
        "\"Full-time enrolment\" means registration for at least 12 credits per semester. Part-time students are not eligible for any award described in these rules.",
        "A student may hold only one Northfield scholarship at a time. Where a student qualifies for more than one award, the award of greater value is granted and the other is withdrawn.",
      ],
    },
    {
      heading: "SECTION 2. MERIT SCHOLARSHIP",
      body: [
        "The Merit Scholarship is a renewable award of 6,000 per academic year, granted on academic performance alone.",
        "To be eligible for the Merit Scholarship a student must satisfy all of the following conditions:",
        "- a cumulative GPA of at least 3.5;",
        "- be entering the second year of study or later;",
        "- have completed a minimum of 24 credits at Northfield University;",
        "- be enrolled full-time for the full academic year;",
        "- hold no existing sports scholarship;",
        "- have no active disciplinary record.",
        "The Merit Scholarship may not be combined with a sports scholarship. A student already holding a sports scholarship who wishes to be considered for the Merit Scholarship must first surrender the sports award in writing to the Office of Student Finance.",
        "First-year students are not eligible for the Merit Scholarship because no cumulative GPA has yet been established. First-year applicants should apply instead for the Entrance Award described in Section 4.",
      ],
    },
    {
      heading: "SECTION 3. SPORTS SCHOLARSHIP",
      body: [
        "The Sports Scholarship is an award of 4,500 per academic year for students representing the University in a recognised competitive sport.",
        "To be eligible for the Sports Scholarship a student must satisfy all of the following conditions:",
        "- a cumulative GPA of at least 2.8;",
        "- be nominated by the Director of Athletics;",
        "- be enrolled full-time for the full academic year;",
        "- hold no existing merit scholarship.",
        "The Sports Scholarship is available to students in any year of study, including first-year students.",
      ],
    },
    {
      heading: "SECTION 4. ENTRANCE AWARD",
      body: [
        "The Entrance Award is a one-off payment of 2,000 for students entering the first year of study.",
        "To be eligible for the Entrance Award a student must satisfy all of the following conditions:",
        "- be entering the first year of study;",
        "- be enrolled full-time;",
        "- have achieved a secondary school leaving average of at least 85 per cent.",
        "The Entrance Award is not renewable and may be held alongside a sports scholarship.",
      ],
    },
    {
      heading: "SECTION 5. HARDSHIP BURSARY",
      body: [
        "The Hardship Bursary provides up to 3,000 per academic year to students in documented financial difficulty.",
        "To be eligible for the Hardship Bursary a student must satisfy all of the following conditions:",
        "- a cumulative GPA of at least 2.0;",
        "- an assessed annual household income below 35,000;",
        "- be enrolled either full-time or part-time.",
        "The Hardship Bursary is assessed on financial need and may be held in addition to any one academic or sports scholarship. It is the only award exempt from the single-award rule in Section 1.",
        "International students are eligible for the Hardship Bursary but must additionally supply evidence of funds held outside their country of origin.",
      ],
    },
    {
      heading: "SECTION 6. APPLICATION PROCEDURE",
      body: [
        "Applications open on 1 February 2026 and close at 17:00 on 31 March 2026. Late applications are not accepted under any circumstances.",
        "To apply, a student must complete the following steps in order:",
        "1. Sign in to the Student Portal and open the Scholarships tab.",
        "2. Select the award applied for and complete the online form.",
        "3. Upload an official transcript showing the cumulative GPA.",
        "4. For the Sports Scholarship, upload the nomination letter from the Director of Athletics.",
        "5. For the Hardship Bursary, upload the completed Financial Circumstances Form and supporting bank statements for the last three months.",
        "6. Submit the application and retain the confirmation reference.",
        "Decisions are communicated by email no later than 15 May 2026. Payment is made in two instalments, in September and January.",
      ],
    },
    {
      heading: "SECTION 7. APPEALS",
      body: [
        "A student may appeal a scholarship decision within 14 calendar days of the decision email.",
        "Appeals must be submitted in writing to the Scholarships Appeal Panel and must state the grounds for appeal. The only admissible grounds are a factual error in the assessment, a procedural irregularity, or new evidence that was not available before the closing date.",
        "Disagreement with the panel's academic judgement is not an admissible ground for appeal.",
        "The panel responds within 21 calendar days. The panel's decision is final.",
      ],
    },
  ],
};

const ACADEMIC_POLICIES: SampleDocument = {
  filename: "Academic_Policies.pdf",
  title: "Northfield University — Academic Policies",
  pages: [
    {
      heading: "SECTION 1. ENROLMENT AND CREDIT LOAD",
      body: [
        "Full-time enrolment requires registration for at least 12 credits per semester. The standard load is 15 credits per semester.",
        "A student may register for a maximum of 18 credits per semester. Registration above 18 credits requires written approval from the Dean of the faculty and a cumulative GPA of at least 3.3.",
        "A student falling below 12 credits is reclassified as part-time from the date of the change. Reclassification may affect scholarship eligibility, visa status for international students, and access to University accommodation.",
      ],
    },
    {
      heading: "SECTION 2. ACADEMIC STANDING",
      body: [
        "A student whose cumulative GPA falls below 2.0 is placed on academic probation for the following semester.",
        "A student on academic probation must meet their faculty adviser at least twice during the semester and may not register for more than 12 credits.",
        "A student who remains below a cumulative GPA of 2.0 after two consecutive semesters of probation is subject to academic dismissal.",
        "Academic probation is recorded internally and is not shown on the official transcript.",
      ],
    },
    {
      heading: "SECTION 3. GRADE APPEALS",
      body: [
        "A student may request a review of a final course grade within 10 working days of the grade being published.",
        "The request must first be made informally to the course instructor. If the matter is unresolved after 5 working days, the student may submit a formal review request to the faculty office.",
        "A formal review considers only whether the grade was calculated correctly and whether the published assessment criteria were applied consistently. It does not re-mark the work.",
        "The outcome of a formal review is issued within 15 working days and is final.",
      ],
    },
    {
      heading: "SECTION 4. ATTENDANCE",
      body: [
        "Attendance of at least 75 per cent of scheduled sessions is required to be eligible to sit the final examination in any course.",
        "Absence for medical reasons is excused on production of a medical certificate submitted within 7 days of the absence.",
        "A student falling below 75 per cent attendance without excused absence receives a grade of Incomplete for the course and must repeat it.",
      ],
    },
    {
      heading: "SECTION 5. ACADEMIC INTEGRITY",
      body: [
        "Plagiarism, unauthorised collaboration, falsification of data, and the use of unauthorised assistance in assessment are breaches of academic integrity.",
        "A first substantiated breach results in a grade of zero for the assessment and a recorded warning. A second breach results in a grade of zero for the course. A third breach is referred to the Disciplinary Committee and may result in suspension or expulsion.",
        "A recorded breach of academic integrity constitutes an active disciplinary record for the purposes of the Scholarship Rules for a period of 24 months from the date of the finding.",
      ],
    },
    {
      heading: "SECTION 6. WITHDRAWAL AND REFUNDS",
      body: [
        "A student withdrawing from a course within the first two weeks of the semester receives a full refund of the course fee and no entry on the transcript.",
        "A withdrawal between weeks three and six attracts a 50 per cent refund and a transcript entry of W.",
        "A withdrawal after week six attracts no refund and a transcript entry of WF, which is counted as a failing grade in the cumulative GPA.",
      ],
    },
  ],
};

const STUDENT_SERVICES: SampleDocument = {
  filename: "Student_Services_Guide.pdf",
  title: "Northfield University — Student Services Guide",
  pages: [
    {
      heading: "SECTION 1. OFFICE HOURS AND CONTACT",
      body: [
        "The Student Services Centre is open Monday to Friday, 09:00 to 17:00, and is closed on public holidays.",
        "General enquiries: studentservices@northfield.example.edu. Telephone: +1 555 0100.",
        "The Office of Student Finance, which administers all scholarships and bursaries, is open Monday to Thursday, 10:00 to 16:00, and can be reached at finance@northfield.example.edu.",
        "Urgent out-of-hours welfare support is available through the 24-hour student helpline on +1 555 0199.",
      ],
    },
    {
      heading: "SECTION 2. ACCOMMODATION",
      body: [
        "On-campus accommodation is guaranteed for all first-year students who apply before 30 June.",
        "Returning students are allocated accommodation by ballot. Students holding a Hardship Bursary are given priority in the ballot.",
        "Accommodation contracts run for 40 weeks and cannot be terminated early except on withdrawal from the University.",
      ],
    },
    {
      heading: "SECTION 3. INTERNATIONAL STUDENT SUPPORT",
      body: [
        "International students must maintain full-time enrolment to comply with student visa conditions. Dropping below 12 credits may invalidate the visa.",
        "The International Office provides visa advice, and must be notified within 7 days of any change of address.",
        "International students are eligible for all scholarships and bursaries described in the Scholarship Rules, subject to the same conditions as domestic students.",
      ],
    },
    {
      heading: "SECTION 4. LIBRARY AND IT",
      body: [
        "The library is open 08:00 to 23:00 during term and 09:00 to 18:00 outside term.",
        "Undergraduate students may borrow up to 12 items at a time for 21 days. Overdue items attract a charge of 0.25 per item per day, capped at 15 per item.",
        "Every student receives 500 pages of free printing per semester. Additional printing is charged at 0.08 per page.",
      ],
    },
    {
      heading: "SECTION 5. CAREERS AND PLACEMENTS",
      body: [
        "The Careers Service offers one-to-one appointments of 30 minutes, bookable up to two weeks in advance.",
        "Students in the third year or later may apply for the Placement Programme, which requires a cumulative GPA of at least 3.0 and no active disciplinary record.",
        "Placement applications close on 15 November for placements beginning the following summer.",
      ],
    },
  ],
};

// =============================================================================
// Organization B — Harborline Logistics
// =============================================================================

const SHIPPING_POLICY: SampleDocument = {
  filename: "Shipping_Policy.pdf",
  title: "Harborline Logistics — Shipping Policy",
  pages: [
    {
      heading: "SECTION 1. SERVICE LEVELS",
      body: [
        "Harborline Logistics offers three service levels: Standard, Express and Same-Day.",
        "Standard delivery is 3 to 5 business days domestically and is available for shipments up to 30 kg.",
        "Express delivery is 1 to 2 business days domestically and is available for shipments up to 20 kg.",
        "Same-Day delivery is available only within a 40 km radius of a Harborline depot, for shipments up to 10 kg, and only for orders placed before 11:00 local time.",
        "International shipping is available at Standard and Express service levels only. Same-Day is not available internationally.",
      ],
    },
    {
      heading: "SECTION 2. PRICING AND FREE SHIPPING",
      body: [
        "Standard domestic shipping is charged at 7.50 per shipment up to 5 kg, plus 1.20 for each additional kilogram.",
        "Express domestic shipping is charged at 18.00 per shipment up to 5 kg, plus 2.40 for each additional kilogram.",
        "Free Standard shipping applies to domestic orders with a value of 75.00 or more. Free shipping does not apply to Express or Same-Day service, to international shipments, or to hazardous goods.",
        "International Standard shipping starts at 34.00 and is quoted per destination zone. A customs handling fee of 12.00 applies to all international shipments.",
      ],
    },
    {
      heading: "SECTION 3. RESTRICTED AND HAZARDOUS GOODS",
      body: [
        "Harborline does not carry the following under any service level: explosives, compressed gases, corrosive substances, radioactive material, and live animals.",
        "Lithium batteries, flammable liquids and aerosols are classified as hazardous goods. Hazardous goods may be shipped at Standard service level only, require a completed Dangerous Goods Declaration, and attract a handling surcharge of 25.00 per shipment.",
        "Hazardous goods are not eligible for free shipping, Express service, Same-Day service, or international shipping.",
        "A shipment found to contain undeclared hazardous goods is held at the depot and the sender is charged a non-refundable inspection fee of 60.00.",
      ],
    },
    {
      heading: "SECTION 4. PACKAGING REQUIREMENTS",
      body: [
        "The sender is responsible for packaging adequate to the contents and the service level.",
        "Fragile items must be packed with at least 50 mm of cushioning on every face and must carry a Fragile label on two opposing sides.",
        "The maximum single-dimension length for any shipment is 150 cm. The maximum combined girth and length is 300 cm.",
        "Shipments that exceed the dimensional limits are reclassified as freight and are quoted separately.",
      ],
    },
    {
      heading: "SECTION 5. DELIVERY ATTEMPTS AND HOLDING",
      body: [
        "Harborline makes two delivery attempts on consecutive business days.",
        "After two failed attempts the shipment is held at the nearest depot for 10 business days and the recipient is notified by SMS and email.",
        "A shipment not collected within 10 business days is returned to the sender. Return carriage is charged to the sender at the original service rate.",
      ],
    },
  ],
};

const RETURNS_AND_CLAIMS: SampleDocument = {
  filename: "Returns_And_Claims.pdf",
  title: "Harborline Logistics — Returns and Claims Policy",
  pages: [
    {
      heading: "SECTION 1. SCOPE",
      body: [
        "This policy governs returns of delivered goods and claims for loss or damage in transit.",
        "A return is initiated by the recipient. A claim is initiated by whoever paid for the carriage.",
      ],
    },
    {
      heading: "SECTION 2. RETURN ELIGIBILITY",
      body: [
        "To be eligible for a return, all of the following conditions must be met:",
        "- the return is requested within 30 days of delivery;",
        "- the goods are unused and in their original packaging;",
        "- the order value is 15.00 or more;",
        "- the goods are not on the list of non-returnable items in Section 3.",
        "A return requested between 31 and 60 days after delivery may be accepted at Harborline's discretion and attracts a restocking fee of 15 per cent of the order value.",
        "No return is accepted more than 60 days after delivery.",
      ],
    },
    {
      heading: "SECTION 3. NON-RETURNABLE ITEMS",
      body: [
        "The following are not returnable under any circumstances: perishable goods, made-to-order items, opened consumables, gift cards, and hazardous goods.",
        "Goods damaged by the recipient after delivery are not returnable but may be the subject of a claim if the damage is shown to have occurred in transit.",
      ],
    },
    {
      heading: "SECTION 4. DAMAGE AND LOSS CLAIMS",
      body: [
        "A claim for visible damage must be raised within 7 calendar days of delivery and must include photographs of the packaging and the contents.",
        "A claim for concealed damage must be raised within 14 calendar days of delivery.",
        "A claim for total loss may be raised once a shipment is 10 business days past its scheduled delivery date, and no later than 60 days after dispatch.",
        "Harborline's standard liability is limited to 100.00 per shipment unless additional transit cover was purchased at the time of booking.",
        "Additional transit cover is available at 1.5 per cent of the declared value, to a maximum declared value of 5,000.00 per shipment.",
      ],
    },
    {
      heading: "SECTION 5. REFUND PROCESSING",
      body: [
        "An approved return is refunded to the original payment method within 10 business days of the goods being received at the depot.",
        "Original shipping charges are refunded only where the return arises from a Harborline error or a damaged shipment.",
        "An approved claim is settled within 20 business days of the claim being accepted.",
      ],
    },
    {
      heading: "SECTION 6. HOW TO RAISE A RETURN OR CLAIM",
      body: [
        "1. Sign in to the Harborline customer portal and open the Shipments tab.",
        "2. Select the shipment and choose either Start a return or Raise a claim.",
        "3. For a return, print the prepaid return label and attach it over the original label.",
        "4. For a claim, upload photographs and, for a loss claim, the proof of value.",
        "5. Submit and retain the reference number.",
        "Returns and claims may also be raised by email to claims@harborline.example.com, quoting the tracking number.",
      ],
    },
  ],
};

const TRAVEL_POLICY: SampleDocument = {
  filename: "Employee_Travel_Policy.pdf",
  title: "Harborline Logistics — Employee Travel and Expenses Policy",
  pages: [
    {
      heading: "SECTION 1. APPROVAL",
      body: [
        "All business travel requires written approval from the employee's line manager before booking.",
        "Travel with a total estimated cost above 2,000.00, and all international travel, additionally requires approval from a department director.",
        "Travel booked without prior approval is not reimbursed.",
      ],
    },
    {
      heading: "SECTION 2. AIR TRAVEL",
      body: [
        "Economy class is the standard for all flights.",
        "Premium economy may be booked where the scheduled flight time exceeds 6 hours.",
        "Business class may be booked only where the scheduled flight time exceeds 9 hours and the traveller is required to work on the day of arrival. Business class requires director approval in every case.",
        "Flights must be booked at least 14 days in advance where the travel date is known.",
      ],
    },
    {
      heading: "SECTION 3. ACCOMMODATION",
      body: [
        "The nightly accommodation cap is 180.00 domestically and 240.00 internationally, inclusive of taxes.",
        "Where a trip exceeds 7 nights, the traveller should use serviced accommodation and the nightly cap is reduced to 140.00 domestically and 190.00 internationally.",
        "Accommodation above the cap requires written pre-approval from a department director and a documented reason.",
      ],
    },
    {
      heading: "SECTION 4. MEALS AND SUBSISTENCE",
      body: [
        "Meals are reimbursed against receipts up to a daily limit of 60.00 domestically and 85.00 internationally.",
        "Alcohol is not reimbursable.",
        "Where a meal is provided as part of a conference or by a client, the daily limit is reduced proportionately.",
      ],
    },
    {
      heading: "SECTION 5. GROUND TRANSPORT AND MILEAGE",
      body: [
        "Public transport should be used where it is practical.",
        "Taxis and ride-hailing services are reimbursable for journeys under 25 km, outside public transport hours, or where the traveller is carrying equipment.",
        "Use of a private vehicle is reimbursed at 0.45 per kilometre for the first 500 km of a trip and 0.28 per kilometre thereafter.",
        "Car hire requires manager approval and is limited to compact or intermediate categories.",
      ],
    },
    {
      heading: "SECTION 6. EXPENSE CLAIMS",
      body: [
        "Expense claims must be submitted within 30 days of the end of the trip. Claims submitted after 60 days are not reimbursed.",
        "Every claim line above 25.00 requires an itemised receipt.",
        "Approved claims are paid with the next monthly payroll run.",
      ],
    },
  ],
};

// =============================================================================

export const SAMPLE_ORGANIZATIONS: SampleOrganization[] = [
  {
    key: "northfield",
    name: "Northfield University",
    email: "northfield@example.edu",
    password: "demo-password-1",
    greeting:
      "Hi! I can answer questions about Northfield's scholarships, academic policies and student services.",
    blurb: "Higher education client — scholarships and academic policy",
    documents: [SCHOLARSHIP_RULES, ACADEMIC_POLICIES, STUDENT_SERVICES],
    sampleQuestions: [
      "I'm a second-year student with a 3.8 GPA and a sports scholarship — can I get the merit award?",
      "What is the maximum nightly accommodation rate for a 10-night international trip?",
    ],
  },
  {
    key: "harborline",
    name: "Harborline Logistics",
    email: "ops@harborline.example.com",
    password: "demo-password-2",
    greeting:
      "Hello! Ask me about Harborline shipping services, returns and claims, or our employee travel policy.",
    blurb: "Logistics client — shipping, returns and travel policy",
    documents: [SHIPPING_POLICY, RETURNS_AND_CLAIMS, TRAVEL_POLICY],
    sampleQuestions: [
      "My 8 kg order was $90 and arrived damaged 12 days ago — can I return it and claim?",
      "Am I eligible for the merit scholarship with a 3.9 GPA?",
    ],
  },
];
