import { BusinessType, FoodType, type PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';
import { SYSTEM_ROLE_PERMISSIONS } from '../src/auth/rbac.constants.js';
import { seedTenantMenuDefaults } from '../src/prisma/tenant-menu-defaults.js';

interface DemoItemDef {
  category: string;
  name: string;
  description: string;
  foodType: FoodType;
  gstBp: 500 | 1800;
  variants: Array<{ name: string; pricePaise: number }>;
  addonGroups?: string[];
  unavailable?: boolean;
}

interface DemoAddonGroupDef {
  name: string;
  minSelect: number;
  maxSelect: number;
  addons: Array<{ name: string; pricePaise: number; foodType: FoodType }>;
}

function plus15PercentPaise(pricePaise: number): number {
  // Integer rounding to nearest 100 paise (₹1) using BigInt/integer arithmetic
  const scaled = Math.trunc((pricePaise * 115 + 50) / 100);
  return Math.trunc((scaled + 50) / 100) * 100;
}

const CLOUD_KITCHEN_ADDONS: DemoAddonGroupDef[] = [
  {
    name: 'Extra Cheese',
    minSelect: 0,
    maxSelect: 2,
    addons: [
      { name: 'Mozzarella Blend', pricePaise: 4000, foodType: 'VEG' },
      { name: 'Cheddar Melt', pricePaise: 3500, foodType: 'VEG' },
    ],
  },
  {
    name: 'Raita & Sides',
    minSelect: 0,
    maxSelect: 2,
    addons: [
      { name: 'Burhani Raita', pricePaise: 3000, foodType: 'VEG' },
      { name: 'Mirchi Ka Salan', pricePaise: 2500, foodType: 'VEG' },
      { name: 'Mint Chutney', pricePaise: 0, foodType: 'VEG' },
    ],
  },
];

const CLOUD_KITCHEN_CATEGORIES = [
  'Biryani',
  'Wraps',
  'Kebabs',
  'Bowls',
  'Desserts',
];

const CLOUD_KITCHEN_ITEMS: DemoItemDef[] = [
  // Biryani (6)
  { category: 'Biryani', name: 'Hyderabadi Chicken Dum Biryani', description: 'Slow-cooked basmati rice with spiced chicken', foodType: 'NON_VEG', gstBp: 500, variants: [{ name: 'Half', pricePaise: 22000 }, { name: 'Full', pricePaise: 36000 }], addonGroups: ['Raita & Sides'] },
  { category: 'Biryani', name: 'Subz Veg Dum Biryani', description: 'Seasonal vegetables layered with saffron rice', foodType: 'VEG', gstBp: 500, variants: [{ name: 'Half', pricePaise: 18000 }, { name: 'Full', pricePaise: 30000 }], addonGroups: ['Raita & Sides'] },
  { category: 'Biryani', name: 'Paneer Tikka Biryani', description: 'Chargrilled paneer cubes tossed in biryani masala', foodType: 'VEG', gstBp: 500, variants: [{ name: 'Half', pricePaise: 21000 }, { name: 'Full', pricePaise: 34000 }], addonGroups: ['Raita & Sides'] },
  { category: 'Biryani', name: 'Mutton Dum Biryani', description: 'Tender mutton marinated overnight with whole spices', foodType: 'NON_VEG', gstBp: 500, variants: [{ name: 'Half', pricePaise: 28000 }, { name: 'Full', pricePaise: 45000 }], addonGroups: ['Raita & Sides'], unavailable: true },
  { category: 'Biryani', name: 'Egg Masala Biryani', description: 'Roasted spiced eggs with fragrant jeera rice', foodType: 'EGG', gstBp: 500, variants: [{ name: 'Half', pricePaise: 17000 }, { name: 'Full', pricePaise: 28000 }], addonGroups: ['Raita & Sides'] },
  { category: 'Biryani', name: 'Chicken 65 Biryani', description: 'Crispy spiced chicken 65 over dum rice', foodType: 'NON_VEG', gstBp: 500, variants: [{ name: 'Regular', pricePaise: 32000 }], addonGroups: ['Raita & Sides'] },
  // Wraps (6)
  { category: 'Wraps', name: 'Paneer Tikka Wrap', description: 'Smoky paneer wrapped in flaky paratha', foodType: 'VEG', gstBp: 500, variants: [{ name: 'Regular', pricePaise: 16000 }], addonGroups: ['Extra Cheese'] },
  { category: 'Wraps', name: 'Chicken Seekh Wrap', description: 'Juicy minced chicken seekh with mint mayo', foodType: 'NON_VEG', gstBp: 500, variants: [{ name: 'Regular', pricePaise: 19000 }], addonGroups: ['Extra Cheese'] },
  { category: 'Wraps', name: 'Falafel Hummus Wrap', description: 'Crispy chickpea falafel with creamy tahini', foodType: 'VEG', gstBp: 500, variants: [{ name: 'Regular', pricePaise: 15000 }], addonGroups: ['Extra Cheese'] },
  { category: 'Wraps', name: 'Double Egg Bhurji Roll', description: 'Street-style spiced scrambled egg roll', foodType: 'EGG', gstBp: 500, variants: [{ name: 'Regular', pricePaise: 13000 }], addonGroups: ['Extra Cheese'] },
  { category: 'Wraps', name: 'Peri Peri Chicken Wrap', description: 'Grilled peri peri chicken with crunchy slaw', foodType: 'NON_VEG', gstBp: 500, variants: [{ name: 'Regular', pricePaise: 20000 }], addonGroups: ['Extra Cheese'] },
  { category: 'Wraps', name: 'Mushroom Pepper Wrap', description: 'Roasted garlic mushrooms and bell peppers', foodType: 'VEG', gstBp: 500, variants: [{ name: 'Regular', pricePaise: 16000 }], addonGroups: ['Extra Cheese'], unavailable: true },
  // Kebabs (6)
  { category: 'Kebabs', name: 'Tandoori Chicken Tikka', description: 'Boneless chicken marinated in yogurt and spices', foodType: 'NON_VEG', gstBp: 500, variants: [{ name: 'Half', pricePaise: 20000 }, { name: 'Full', pricePaise: 36000 }], addonGroups: ['Raita & Sides'] },
  { category: 'Kebabs', name: 'Malai Paneer Tikka', description: 'Creamy cashew-marinated cottage cheese', foodType: 'VEG', gstBp: 500, variants: [{ name: 'Regular', pricePaise: 24000 }], addonGroups: ['Raita & Sides'] },
  { category: 'Kebabs', name: 'Hara Bhara Kebab', description: 'Spinach, peas, and potato patties', foodType: 'VEG', gstBp: 500, variants: [{ name: 'Regular', pricePaise: 18000 }], addonGroups: ['Raita & Sides'] },
  { category: 'Kebabs', name: 'Mutton Galouti Kebab', description: 'Melt-in-mouth Lucknowi minced kebab', foodType: 'NON_VEG', gstBp: 500, variants: [{ name: 'Regular', pricePaise: 32000 }], addonGroups: ['Raita & Sides'] },
  { category: 'Kebabs', name: 'Dahi Ke Kebab', description: 'Crisp hung-curd patties with cardamom', foodType: 'VEG', gstBp: 500, variants: [{ name: 'Regular', pricePaise: 20000 }], addonGroups: ['Raita & Sides'] },
  { category: 'Kebabs', name: 'Reshmi Chicken Seekh', description: 'Silky spiced chicken skewers', foodType: 'NON_VEG', gstBp: 500, variants: [{ name: 'Regular', pricePaise: 26000 }], addonGroups: ['Raita & Sides'] },
  // Bowls (6)
  { category: 'Bowls', name: 'Dal Makhani Rice Bowl', description: '24-hour simmered black lentils with jeera rice', foodType: 'VEG', gstBp: 500, variants: [{ name: 'Regular', pricePaise: 21000 }], addonGroups: ['Raita & Sides'] },
  { category: 'Bowls', name: 'Butter Chicken Rice Bowl', description: 'Classic makhani gravy with steamed basmati', foodType: 'NON_VEG', gstBp: 500, variants: [{ name: 'Regular', pricePaise: 25000 }], addonGroups: ['Extra Cheese', 'Raita & Sides'] },
  { category: 'Bowls', name: 'Rajma Chawal Bowl', description: 'Homestyle red kidney beans and basmati rice', foodType: 'VEG', gstBp: 500, variants: [{ name: 'Regular', pricePaise: 18000 }], addonGroups: ['Raita & Sides'] },
  { category: 'Bowls', name: 'Kadai Paneer Bowl', description: 'Bell pepper paneer curry with pulao', foodType: 'VEG', gstBp: 500, variants: [{ name: 'Regular', pricePaise: 23000 }], addonGroups: ['Raita & Sides'] },
  { category: 'Bowls', name: 'Chilli Chicken Fried Rice Bowl', description: 'Wok-tossed chilli chicken with veg fried rice', foodType: 'NON_VEG', gstBp: 500, variants: [{ name: 'Regular', pricePaise: 24000 }] },
  { category: 'Bowls', name: 'Egg Curry Rice Bowl', description: 'Spiced onion-tomato egg curry with rice', foodType: 'EGG', gstBp: 500, variants: [{ name: 'Regular', pricePaise: 19000 }], unavailable: true },
  // Desserts (6)
  { category: 'Desserts', name: 'Gulab Jamun (2 pcs)', description: 'Warm khoya dumplings in rose syrup', foodType: 'VEG', gstBp: 500, variants: [{ name: 'Regular', pricePaise: 8000 }] },
  { category: 'Desserts', name: 'Shahi Tukda', description: 'Saffron rabri over crisp ghee toast', foodType: 'VEG', gstBp: 500, variants: [{ name: 'Regular', pricePaise: 14000 }] },
  { category: 'Desserts', name: 'Dark Chocolate Brownie', description: 'Fudgy walnut brownie', foodType: 'EGG', gstBp: 500, variants: [{ name: 'Regular', pricePaise: 13000 }] },
  { category: 'Desserts', name: 'Matka Phirni', description: 'Chilled cardamom rice pudding in clay pot', foodType: 'VEG', gstBp: 500, variants: [{ name: 'Regular', pricePaise: 11000 }] },
  { category: 'Desserts', name: 'Moong Dal Halwa', description: 'Rich slow-roasted lentil halwa', foodType: 'VEG', gstBp: 500, variants: [{ name: 'Regular', pricePaise: 15000 }] },
  { category: 'Desserts', name: 'Rasmalai (2 pcs)', description: 'Soft chhena patties in saffron milk', foodType: 'VEG', gstBp: 500, variants: [{ name: 'Regular', pricePaise: 12000 }] },
];

const RESTAURANT_ADDONS: DemoAddonGroupDef[] = [
  {
    name: 'Toppings & Extras',
    minSelect: 0,
    maxSelect: 3,
    addons: [
      { name: 'Extra Butter', pricePaise: 2500, foodType: 'VEG' },
      { name: 'Extra Cheese', pricePaise: 4500, foodType: 'VEG' },
      { name: 'Boiled Egg', pricePaise: 3000, foodType: 'EGG' },
    ],
  },
  {
    name: 'Dips & Chutneys',
    minSelect: 0,
    maxSelect: 2,
    addons: [
      { name: 'Garlic Mayo', pricePaise: 2000, foodType: 'VEG' },
      { name: 'Tamarind Chutney', pricePaise: 0, foodType: 'VEG' },
    ],
  },
];

const RESTAURANT_CATEGORIES = [
  'Starters',
  'Mains',
  'Breads',
  'Rice & Biryani',
  'Chinese',
  'Beverages',
  'Desserts',
];

function buildRestaurantItems(): DemoItemDef[] {
  const byCategory: Array<{
    cat: string;
    gstBp: 500 | 1800;
    items: Array<[string, FoodType, number, boolean?]>;
  }> = [
    {
      cat: 'Starters',
      gstBp: 500,
      items: [
        ['Paneer Tikka', 'VEG', 24000, true],
        ['Crispy Corn', 'VEG', 19000],
        ['Mushroom 65', 'VEG', 21000],
        ['Chicken Lollipop', 'NON_VEG', 26000, true],
        ['Tandoori Prawns', 'NON_VEG', 38000],
        ['Veg Spring Rolls', 'VEG', 18000],
        ['Mutton Seekh Kebab', 'NON_VEG', 32000],
        ['Cheese Garlic Bruschetta', 'VEG', 20000],
      ],
    },
    {
      cat: 'Mains',
      gstBp: 500,
      items: [
        ['Butter Chicken', 'NON_VEG', 34000, true],
        ['Paneer Butter Masala', 'VEG', 28000, true],
        ['Dal Makhani', 'VEG', 24000, true],
        ['Dal Tadka', 'VEG', 20000],
        ['Palak Paneer', 'VEG', 27000],
        ['Kadai Chicken', 'NON_VEG', 33000],
        ['Mutton Rogan Josh', 'NON_VEG', 42000],
        ['Malai Kofta', 'VEG', 29000],
        ['Egg Curry', 'EGG', 22000],
        ['Goan Fish Curry', 'NON_VEG', 36000],
      ],
    },
    {
      cat: 'Breads',
      gstBp: 500,
      items: [
        ['Tandoori Roti', 'VEG', 3500],
        ['Butter Roti', 'VEG', 4500],
        ['Plain Naan', 'VEG', 5500],
        ['Butter Naan', 'VEG', 6500],
        ['Garlic Naan', 'VEG', 8000],
        ['Cheese Chilli Naan', 'VEG', 11000],
        ['Laccha Paratha', 'VEG', 7000],
        ['Stuffed Kulcha', 'VEG', 9500],
      ],
    },
    {
      cat: 'Rice & Biryani',
      gstBp: 500,
      items: [
        ['Steamed Basmati Rice', 'VEG', 13000],
        ['Jeera Rice', 'VEG', 16000],
        ['Peas Pulao', 'VEG', 18000],
        ['Veg Dum Biryani', 'VEG', 26000, true],
        ['Chicken Dum Biryani', 'NON_VEG', 32000, true],
        ['Mutton Biryani', 'NON_VEG', 40000],
      ],
    },
    {
      cat: 'Chinese',
      gstBp: 500,
      items: [
        ['Veg Hakka Noodles', 'VEG', 21000],
        ['Chicken Schezwan Noodles', 'NON_VEG', 25000],
        ['Veg Manchurian Gravy', 'VEG', 22000],
        ['Chilli Paneer Dry', 'VEG', 24000],
        ['Chilli Chicken Dry', 'NON_VEG', 27000],
        ['Egg Fried Rice', 'EGG', 21000],
      ],
    },
    {
      cat: 'Beverages',
      gstBp: 1800,
      items: [
        ['Fresh Lime Soda', 'NONE', 9000],
        ['Masala Chaas', 'VEG', 8000],
        ['Sweet Lassi', 'VEG', 11000],
        ['Mango Lassi', 'VEG', 13000],
        ['Cold Coffee', 'VEG', 15000],
        ['Virgin Mojito', 'NONE', 14000],
        ['Filter Coffee', 'VEG', 7000],
      ],
    },
    {
      cat: 'Desserts',
      gstBp: 500,
      items: [
        ['Gulab Jamun', 'VEG', 9000],
        ['Rasmalai', 'VEG', 13000],
        ['Gajar Ka Halwa', 'VEG', 15000],
        ['Vanilla Ice Cream', 'VEG', 10000],
        ['Sizzling Brownie', 'EGG', 19000],
      ],
    },
  ];

  const out: DemoItemDef[] = [];
  for (const group of byCategory) {
    for (const [name, foodType, pricePaise, hasHalfFull] of group.items) {
      out.push({
        category: group.cat,
        name,
        description: `${name} prepared fresh to order`,
        foodType,
        gstBp: group.gstBp,
        variants: hasHalfFull
          ? [
              { name: 'Half', pricePaise: Math.trunc((pricePaise * 65) / 10000) * 100 },
              { name: 'Full', pricePaise },
            ]
          : [{ name: 'Regular', pricePaise }],
        addonGroups:
          group.cat === 'Starters'
            ? ['Dips & Chutneys']
            : group.cat === 'Mains'
              ? ['Toppings & Extras']
              : undefined,
      });
    }
  }
  return out;
}

async function upsertDemoTenant(
  prisma: PrismaClient,
  config: {
    tenantName: string;
    outletName: string;
    outletCode: string;
    businessType: BusinessType;
    ownerPhone: string;
    ownerName: string;
    managerUsername: string;
    managerPhone: string;
    cashierUsername: string;
    cashierPhone: string;
    cashierPin: string;
    categories: string[];
    addonGroups: DemoAddonGroupDef[];
    items: DemoItemDef[];
    applyOnlineMarkup: boolean;
  },
) {
  const growthPlan = await prisma.plan.findUniqueOrThrow({
    where: { code: 'growth' },
  });

  const allPerms = await prisma.permission.findMany();
  const permIdByCode = new Map(allPerms.map((p) => [p.code, p.id]));

  // Find or create tenant by name
  let tenant = await prisma.tenant.findFirst({
    where: { name: config.tenantName },
  });
  if (!tenant) {
    tenant = await prisma.tenant.create({
      data: {
        name: config.tenantName,
        status: 'ACTIVE',
        planId: growthPlan.id,
        onboarding: {
          currentStep: 4,
          completedSteps: [1, 2, 3, 4],
          skippedSteps: [],
        },
      },
    });
  }

  // Ensure tenant roles exist
  const roleIdByName = new Map<string, string>();
  for (const [roleName, permCodes] of Object.entries(SYSTEM_ROLE_PERMISSIONS)) {
    let role = await prisma.role.findFirst({
      where: { tenantId: tenant.id, name: roleName },
    });
    if (!role) {
      role = await prisma.role.create({
        data: { tenantId: tenant.id, name: roleName, isSystem: true },
      });
    }
    roleIdByName.set(roleName, role.id);

    for (const code of permCodes) {
      const permissionId = permIdByCode.get(code);
      if (!permissionId) continue;
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId } },
        update: {},
        create: { roleId: role.id, permissionId },
      });
    }
  }

  // Ensure outlet exists
  let outlet = await prisma.outlet.findUnique({
    where: { code: config.outletCode },
  });
  if (!outlet) {
    outlet = await prisma.outlet.create({
      data: {
        tenantId: tenant.id,
        name: config.outletName,
        code: config.outletCode,
        businessType: config.businessType,
        modules:
          config.businessType === 'CLOUD_KITCHEN'
            ? { tables: false, kds: true, aggregators: true, dineIn: false }
            : { tables: true, kds: true, aggregators: false, dineIn: true },
        settings: { pricesIncludeGst: false },
      },
    });
  }

  // Ensure Owner, Manager, Cashier users exist and are assigned to the outlet
  const cashierPinHash = await argon2.hash(config.cashierPin);
  const usersToEnsure = [
    {
      username: `${config.outletCode.toLowerCase()}_owner`,
      name: config.ownerName,
      phone: config.ownerPhone,
      roleName: 'Owner',
      pinHash: null,
    },
    {
      username: config.managerUsername,
      name: `${config.tenantName} Manager`,
      phone: config.managerPhone,
      roleName: 'Manager',
      pinHash: null,
    },
    {
      username: config.cashierUsername,
      name: `${config.tenantName} Cashier`,
      phone: config.cashierPhone,
      roleName: 'Cashier',
      pinHash: cashierPinHash,
    },
  ];

  for (const u of usersToEnsure) {
    const roleId = roleIdByName.get(u.roleName)!;
    const user = await prisma.appUser.upsert({
      where: { tenantId_username: { tenantId: tenant.id, username: u.username } },
      update: {
        name: u.name,
        phone: u.phone,
        roleId,
        ...(u.pinHash ? { pinHash: u.pinHash } : {}),
        status: 'ACTIVE',
      },
      create: {
        tenantId: tenant.id,
        name: u.name,
        username: u.username,
        phone: u.phone,
        roleId,
        pinHash: u.pinHash,
        status: 'ACTIVE',
      },
    });

    await prisma.userOutlet.upsert({
      where: { userId_outletId: { userId: user.id, outletId: outlet.id } },
      update: {},
      create: { tenantId: tenant.id, userId: user.id, outletId: outlet.id },
    });
  }

  // Seed default channels & tax rules idempotently
  await prisma.$transaction(async (tx) => {
    await seedTenantMenuDefaults(tx, tenant.id);
  });

  const [channels, taxRules] = await Promise.all([
    prisma.salesChannel.findMany({ where: { tenantId: tenant.id, archivedAt: null } }),
    prisma.taxRule.findMany({ where: { tenantId: tenant.id, archivedAt: null } }),
  ]);
  const onlineChannel = channels.find((c) => c.code === 'ONLINE');
  const taxRuleByRateBp = new Map(taxRules.map((t) => [t.rateBp, t.id]));

  // Add-on groups
  const addonGroupIdByName = new Map<string, string>();
  for (const gDef of config.addonGroups) {
    let group = await prisma.addonGroup.findFirst({
      where: { tenantId: tenant.id, name: gDef.name, archivedAt: null },
    });
    if (!group) {
      group = await prisma.addonGroup.create({
        data: {
          tenantId: tenant.id,
          name: gDef.name,
          minSelect: gDef.minSelect,
          maxSelect: gDef.maxSelect,
        },
      });
    }
    addonGroupIdByName.set(gDef.name, group.id);

    for (let i = 0; i < gDef.addons.length; i++) {
      const aDef = gDef.addons[i];
      const existingAddon = await prisma.addon.findFirst({
        where: { tenantId: tenant.id, groupId: group.id, name: aDef.name, archivedAt: null },
      });
      if (!existingAddon) {
        await prisma.addon.create({
          data: {
            tenantId: tenant.id,
            groupId: group.id,
            name: aDef.name,
            pricePaise: aDef.pricePaise,
            foodType: aDef.foodType,
            sortOrder: i,
          },
        });
      }
    }
  }

  // Categories
  const categoryIdByName = new Map<string, string>();
  for (let i = 0; i < config.categories.length; i++) {
    const catName = config.categories[i];
    let cat = await prisma.menuCategory.findFirst({
      where: { tenantId: tenant.id, name: catName, archivedAt: null },
    });
    if (!cat) {
      cat = await prisma.menuCategory.create({
        data: { tenantId: tenant.id, name: catName, sortOrder: i },
      });
    }
    categoryIdByName.set(catName, cat.id);
  }

  // Items, variants, channel prices, addon attachments, availability
  for (let i = 0; i < config.items.length; i++) {
    const itemDef = config.items[i];
    const categoryId = categoryIdByName.get(itemDef.category)!;
    const taxRuleId = taxRuleByRateBp.get(itemDef.gstBp)!;

    let item = await prisma.menuItem.findFirst({
      where: { tenantId: tenant.id, categoryId, name: itemDef.name, archivedAt: null },
    });
    if (!item) {
      item = await prisma.menuItem.create({
        data: {
          tenantId: tenant.id,
          categoryId,
          name: itemDef.name,
          description: itemDef.description,
          foodType: itemDef.foodType,
          taxRuleId,
          sortOrder: i,
        },
      });
    }

    for (let vIdx = 0; vIdx < itemDef.variants.length; vIdx++) {
      const vDef = itemDef.variants[vIdx];
      let variant = await prisma.variant.findFirst({
        where: { tenantId: tenant.id, itemId: item.id, name: vDef.name, archivedAt: null },
      });
      if (!variant) {
        variant = await prisma.variant.create({
          data: {
            tenantId: tenant.id,
            itemId: item.id,
            name: vDef.name,
            pricePaise: vDef.pricePaise,
            sortOrder: vIdx,
          },
        });
      }

      if (config.applyOnlineMarkup && onlineChannel) {
        await prisma.channelPrice.upsert({
          where: {
            variantId_channelId: {
              variantId: variant.id,
              channelId: onlineChannel.id,
            },
          },
          update: {},
          create: {
            tenantId: tenant.id,
            variantId: variant.id,
            channelId: onlineChannel.id,
            pricePaise: plus15PercentPaise(vDef.pricePaise),
          },
        });
      }
    }

    if (itemDef.addonGroups) {
      for (let gIdx = 0; gIdx < itemDef.addonGroups.length; gIdx++) {
        const groupId = addonGroupIdByName.get(itemDef.addonGroups[gIdx]);
        if (!groupId) continue;
        await prisma.itemAddonGroup.upsert({
          where: { itemId_groupId: { itemId: item.id, groupId } },
          update: { sortOrder: gIdx },
          create: {
            tenantId: tenant.id,
            itemId: item.id,
            groupId,
            sortOrder: gIdx,
          },
        });
      }
    }

    if (itemDef.unavailable) {
      await prisma.itemOutletAvailability.upsert({
        where: { itemId_outletId: { itemId: item.id, outletId: outlet.id } },
        update: { isAvailable: false },
        create: {
          tenantId: tenant.id,
          itemId: item.id,
          outletId: outlet.id,
          isAvailable: false,
        },
      });
    }
  }

  console.log(
    `✅ Seeded "${config.tenantName}" (${config.items.length} items, ${config.categories.length} categories, Cashier PIN: ${config.cashierPin})`,
  );
}

export async function seedDemoTenants(prisma: PrismaClient): Promise<void> {
  await upsertDemoTenant(prisma, {
    tenantName: 'Demo Cloud Kitchen',
    outletName: 'Demo Cloud Kitchen - Koramangala',
    outletCode: 'DCK001',
    businessType: 'CLOUD_KITCHEN',
    ownerPhone:
      process.env.DEMO_CLOUD_KITCHEN_OWNER_PHONE?.trim() || '+919000000011',
    ownerName: 'Cloud Kitchen Owner',
    managerUsername: 'ck_manager',
    managerPhone: '+919000000012',
    cashierUsername: 'ck_cashier',
    cashierPhone: '+919000000013',
    cashierPin: '1234',
    categories: CLOUD_KITCHEN_CATEGORIES,
    addonGroups: CLOUD_KITCHEN_ADDONS,
    items: CLOUD_KITCHEN_ITEMS,
    applyOnlineMarkup: true,
  });

  await upsertDemoTenant(prisma, {
    tenantName: 'Demo Restaurant',
    outletName: 'Demo Restaurant - Indiranagar',
    outletCode: 'DRS001',
    businessType: 'RESTAURANT',
    ownerPhone:
      process.env.DEMO_RESTAURANT_OWNER_PHONE?.trim() || '+919000000021',
    ownerName: 'Restaurant Owner',
    managerUsername: 'rest_manager',
    managerPhone: '+919000000022',
    cashierUsername: 'rest_cashier',
    cashierPhone: '+919000000023',
    cashierPin: '1234',
    categories: RESTAURANT_CATEGORIES,
    addonGroups: RESTAURANT_ADDONS,
    items: buildRestaurantItems(),
    applyOnlineMarkup: false,
  });
}
