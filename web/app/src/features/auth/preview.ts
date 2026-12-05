/*
 * Stand-in data for the screens until the server endpoints in
 * docs/building/login.md exist. Nothing here is a real credential.
 */

export interface Team {
  id: string;
  name: string;
  description: string;
}

export const previewTeams: readonly Team[] = [
  {
    id: "platform-analytics",
    name: "Platform Analytics",
    description: "Database Explorer and shared queries",
  },
  {
    id: "quality-engineering",
    name: "Quality Engineering",
    description: "Test runs and validation data",
  },
];

export const previewSetupKey = "JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP";

export const previewRecoveryCodes: readonly string[] = [
  "K7Q2-M9XP-4TZA",
  "R3VN-8HWD-2LQE",
  "C6JT-5PZM-9XKB",
  "W2EF-7NQR-3HVA",
  "M8LD-4TCX-6PZW",
  "H5QB-2RVN-8EJT",
  "Z9KC-3WMF-5DLQ",
  "T4PX-6JHB-7NRC",
  "E7VW-9QLZ-2MKD",
  "N3RJ-5CXT-4WFH",
];
