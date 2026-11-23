import type { MaterialList } from "@repo/contents/_types/subject/material";
import { BASE_PATH } from ".";

const enMaterials: MaterialList = [
  {
    title: "Try Out",
    description: "Real exam simulation to sharpen your skills and build confidence.",
    href: BASE_PATH,
    items: [
      { title: "Set 1", href: `${BASE_PATH}/set-1` },
      { title: "Set 2", href: `${BASE_PATH}/set-2` },
      { title: "Set 3", href: `${BASE_PATH}/set-3` },
      { title: "Set 4", href: `${BASE_PATH}/set-4` },
      { title: "Set 5", href: `${BASE_PATH}/set-5` },
    ],
  },
];

export default enMaterials;
