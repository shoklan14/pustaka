import type { MaterialList } from "@repo/contents/_types/subject/material";
import { BASE_PATH } from ".";

const enMaterials: MaterialList = [
  {
    title: "Fundamentals of Chemistry",
    description: "",
    href: `${BASE_PATH}/fundamentals-of-chemistry`,
    items: [
      {
        title: "Atomic Structure",
        href: `${BASE_PATH}/fundamentals-of-chemistry/atomic-structure`,
      },
      {
        title: "The Periodic Table",
        href: `${BASE_PATH}/fundamentals-of-chemistry/the-periodic-table`,
      },
      {
        title: "Chemical Bonding",
        href: `${BASE_PATH}/fundamentals-of-chemistry/chemical-bonding`,
      },
      {
        title: "VSEPR & Molecular Shape",
        href: `${BASE_PATH}/fundamentals-of-chemistry/vsepr-and-molecular-shape`,
      },
    ],
  },
  {
    title: "States of Matter & Gas Laws",
    description: "",
    href: `${BASE_PATH}/states-of-matter-and-gas-laws`,
    items: [
      {
        title: "States of Matter",
        href: `${BASE_PATH}/states-of-matter-and-gas-laws/states-of-matter`,
      },
      {
        title: "Ideal Gas Laws",
        href: `${BASE_PATH}/states-of-matter-and-gas-laws/ideal-gas-laws`,
      },
    ],
  },
  {
    title: "Chemical Reactions & Stoichiometry",
    description: "",
    href: `${BASE_PATH}/chemical-reactions-and-stoichiometry`,
    items: [
      {
        title: "The Mole and Avogadro's Constant",
        href: `${BASE_PATH}/chemical-reactions-and-stoichiometry/the-mole-and-avogadro`,
      },
      {
        title: "Balancing Equations & Stoichiometry",
        href: `${BASE_PATH}/chemical-reactions-and-stoichiometry/balancing-equations-and-stoichiometry`,
      },
      {
        title: "Solutions and Concentration",
        href: `${BASE_PATH}/chemical-reactions-and-stoichiometry/solutions-and-concentration`,
      },
    ],
  },
  {
    title: "Kinetics & Equilibria",
    description: "",
    href: `${BASE_PATH}/kinetics-and-equilibria`,
    items: [
      {
        title: "Chemical Kinetics",
        href: `${BASE_PATH}/kinetics-and-equilibria/chemical-kinetics`,
      },
      {
        title: "Chemical Equilibria",
        href: `${BASE_PATH}/kinetics-and-equilibria/chemical-equilibria`,
      },
    ],
  },
  {
    title: "Acids and Bases",
    description: "",
    href: `${BASE_PATH}/acids-and-bases`,
    items: [
      {
        title: "Acid-Base Theories",
        href: `${BASE_PATH}/acids-and-bases/acid-base-theories`,
      },
      {
        title: "pH and Aqueous Solutions",
        href: `${BASE_PATH}/acids-and-bases/ph-and-aqueous-solutions`,
      },
      {
        title: "Buffer Solutions",
        href: `${BASE_PATH}/acids-and-bases/buffer-solutions`,
      },
    ],
  },
  {
    title: "Redox Chemistry",
    description: "",
    href: `${BASE_PATH}/redox-chemistry`,
    items: [
      {
        title: "Oxidation and Reduction",
        href: `${BASE_PATH}/redox-chemistry/oxidation-and-reduction`,
      },
    ],
  },
  {
    title: "Organic Chemistry",
    description: "",
    href: `${BASE_PATH}/organic-chemistry`,
    items: [
      {
        title: "Introduction to Organic Chemistry",
        href: `${BASE_PATH}/organic-chemistry/introduction-to-organic-chemistry`,
      },
      {
        title: "Functional Groups",
        href: `${BASE_PATH}/organic-chemistry/functional-groups`,
      },
      {
        title: "Properties of Organic Compounds",
        href: `${BASE_PATH}/organic-chemistry/properties-of-organic-compounds`,
      },
    ],
  },
];

export default enMaterials;
