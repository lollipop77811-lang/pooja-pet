export type FoodType = 'VEG' | 'NON_VEG' | 'EGG' | 'NONE';

export interface PosMenuCategory {
  id: string;
  name: string;
  sortOrder: number;
}

export interface PosMenuVariant {
  id: string;
  name: string;
  pricePaise: number;
}

export interface PosMenuItem {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  foodType: FoodType;
  imageUrl: string | null;
  sortOrder: number;
  isAvailable: boolean;
  taxRateBp: number;
  variants: PosMenuVariant[];
  addonGroupIds: string[];
}

export interface PosMenuAddon {
  id: string;
  name: string;
  pricePaise: number;
  foodType: FoodType;
}

export interface PosMenuAddonGroup {
  id: string;
  name: string;
  minSelect: number;
  maxSelect: number;
  addons: PosMenuAddon[];
}

export interface PosMenuSettings {
  pricesIncludeGst: boolean;
}

export interface PosMenuResponse {
  menuVersion: number;
  generatedAt: string;
  categories: PosMenuCategory[];
  items: PosMenuItem[];
  addonGroups: PosMenuAddonGroup[];
  settings: PosMenuSettings;
}

export interface MenuVersionResponse {
  menuVersion: number;
}
