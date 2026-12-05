// Allowed blocks: the short ids the designer uses -> real Minecraft ids.
// A few are swapped for safety: copper is waxed (never oxidizes), leaves are persistent (never decay),
// and lava becomes magma so a build can't set itself or the world on fire.
//
// Each block has a kind, which decides the states it can carry (facing, half, open, hanging, axis) and how its
// Minecraft id is written once the build is turned to face the player. Full cubes are the default kind.

/** full: a plain cube. The rest are detail blocks: see-through for culling, and only merged with identical cells. */
export type Kind = "full" | "stairs" | "slab" | "door" | "trapdoor" | "thin" | "axis" | "lantern" | "facing" | "detail" | "carpet" | "bed";

type Entry = readonly [mc: string, label: string, color: string, kind?: Kind];

export const BLOCKS = {
  // Full blocks (the original 48).
  stone: ["minecraft:stone_bricks", "Stone bricks", "#8D9093"],
  cobble: ["minecraft:cobblestone", "Cobblestone", "#6E7275"],
  deepslate: ["minecraft:deepslate_bricks", "Deepslate", "#4A4B50"],
  andesite: ["minecraft:polished_andesite", "Andesite", "#9A9C9C"],
  white: ["minecraft:white_concrete", "White concrete", "#ECEBE4"],
  lightgray: ["minecraft:light_gray_concrete", "Light gray concrete", "#B4B6B3"],
  gray: ["minecraft:gray_concrete", "Gray concrete", "#5F6366"],
  black: ["minecraft:black_concrete", "Black concrete", "#1E1F23"],
  red: ["minecraft:red_concrete", "Red concrete", "#BC3D30"],
  orange: ["minecraft:orange_concrete", "Orange concrete", "#E2742A"],
  yellow: ["minecraft:yellow_concrete", "Yellow concrete", "#EDC234"],
  lime: ["minecraft:lime_concrete", "Lime concrete", "#7CC13B"],
  green: ["minecraft:green_concrete", "Green concrete", "#4F6F2A"],
  cyan: ["minecraft:cyan_concrete", "Cyan concrete", "#25898F"],
  lightblue: ["minecraft:light_blue_concrete", "Light blue concrete", "#4DAFDC"],
  blue: ["minecraft:blue_concrete", "Blue concrete", "#2E3F9C"],
  purple: ["minecraft:purple_concrete", "Purple concrete", "#6E2FA0"],
  magenta: ["minecraft:magenta_concrete", "Magenta concrete", "#AE44A8"],
  pink: ["minecraft:pink_concrete", "Pink concrete", "#E58FB0"],
  brown: ["minecraft:brown_concrete", "Brown concrete", "#6A4429"],
  plank: ["minecraft:oak_planks", "Oak planks", "#B48B57"],
  spruce: ["minecraft:spruce_planks", "Spruce planks", "#7A5A36"],
  birch: ["minecraft:birch_planks", "Birch planks", "#D9C98F"],
  dark: ["minecraft:dark_oak_planks", "Dark oak planks", "#4C3726"],
  log: ["minecraft:oak_log", "Oak log", "#6B4F2E", "axis"],
  sprucelog: ["minecraft:spruce_log", "Spruce log", "#3E2D1C", "axis"],
  leaves: ["minecraft:oak_leaves[persistent=true]", "Oak leaves", "#4C8A34"],
  moss: ["minecraft:moss_block", "Moss block", "#5D7B32"],
  brick: ["minecraft:bricks", "Bricks", "#9C4733"],
  sand: ["minecraft:sandstone", "Sandstone", "#DDC890"],
  sandDark: ["minecraft:cut_sandstone", "Cut sandstone", "#C4A86C"],
  terracotta: ["minecraft:terracotta", "Terracotta", "#A65F3E"],
  quartz: ["minecraft:quartz_block", "Quartz block", "#EFEAE1"],
  glass: ["minecraft:glass", "Glass", "#A9DCE8"],
  glow: ["minecraft:glowstone", "Glowstone", "#FFD56E"],
  lantern: ["minecraft:sea_lantern", "Sea lantern", "#CFE8E2"],
  gold: ["minecraft:gold_block", "Gold block", "#F0C03A"],
  iron: ["minecraft:iron_block", "Iron block", "#DCDCDC"],
  copper: ["minecraft:waxed_copper_block", "Copper block", "#C26C48"],
  oxidized: ["minecraft:waxed_oxidized_copper", "Oxidized copper", "#53A28B"],
  water: ["minecraft:water", "Water", "#3F76E4"],
  lava: ["minecraft:magma_block", "Magma (lava stand-in)", "#E5671A"],
  snow: ["minecraft:snow_block", "Snow block", "#F7FAFA"],
  ice: ["minecraft:packed_ice", "Packed ice", "#9CC0F5"],
  hay: ["minecraft:hay_block", "Hay bale", "#C9A52B"],
  obsidian: ["minecraft:obsidian", "Obsidian", "#1F1730"],
  netherbrick: ["minecraft:nether_bricks", "Nether bricks", "#3B1D22"],
  prismarine: ["minecraft:prismarine", "Prismarine", "#5FA394"],

  // Stairs: facing = the direction they climb toward; half = bottom (default) or top (upside down).
  oak_stairs: ["minecraft:oak_stairs", "Oak stairs", "#B48B57", "stairs"],
  spruce_stairs: ["minecraft:spruce_stairs", "Spruce stairs", "#7A5A36", "stairs"],
  dark_oak_stairs: ["minecraft:dark_oak_stairs", "Dark oak stairs", "#4C3726", "stairs"],
  stone_stairs: ["minecraft:stone_brick_stairs", "Stone brick stairs", "#8D9093", "stairs"],
  cobble_stairs: ["minecraft:cobblestone_stairs", "Cobblestone stairs", "#6E7275", "stairs"],
  sand_stairs: ["minecraft:sandstone_stairs", "Sandstone stairs", "#DDC890", "stairs"],
  deepslate_stairs: ["minecraft:deepslate_brick_stairs", "Deepslate stairs", "#4A4B50", "stairs"],
  quartz_stairs: ["minecraft:quartz_stairs", "Quartz stairs", "#EFEAE1", "stairs"],
  brick_stairs: ["minecraft:brick_stairs", "Brick stairs", "#9C4733", "stairs"],
  // Slabs: half = bottom (default), top, or double.
  oak_slab: ["minecraft:oak_slab", "Oak slab", "#B48B57", "slab"],
  spruce_slab: ["minecraft:spruce_slab", "Spruce slab", "#7A5A36", "slab"],
  dark_oak_slab: ["minecraft:dark_oak_slab", "Dark oak slab", "#4C3726", "slab"],
  stone_slab: ["minecraft:stone_brick_slab", "Stone brick slab", "#8D9093", "slab"],
  cobble_slab: ["minecraft:cobblestone_slab", "Cobblestone slab", "#6E7275", "slab"],
  sand_slab: ["minecraft:sandstone_slab", "Sandstone slab", "#DDC890", "slab"],
  deepslate_slab: ["minecraft:deepslate_brick_slab", "Deepslate slab", "#4A4B50", "slab"],
  quartz_slab: ["minecraft:quartz_slab", "Quartz slab", "#EFEAE1", "slab"],
  brick_slab: ["minecraft:brick_slab", "Brick slab", "#9C4733", "slab"],
  smooth_slab: ["minecraft:smooth_stone_slab", "Smooth stone slab", "#A3A3A3", "slab"],
  // Doors (two blocks tall, placed together) and trapdoors.
  oak_door: ["minecraft:oak_door", "Oak door", "#9C7748", "door"],
  spruce_door: ["minecraft:spruce_door", "Spruce door", "#6B4E2F", "door"],
  dark_oak_door: ["minecraft:dark_oak_door", "Dark oak door", "#45311F", "door"],
  iron_door: ["minecraft:iron_door", "Iron door", "#C9C9C9", "door"],
  oak_trapdoor: ["minecraft:oak_trapdoor", "Oak trapdoor", "#9C7748", "trapdoor"],
  spruce_trapdoor: ["minecraft:spruce_trapdoor", "Spruce trapdoor", "#6B4E2F", "trapdoor"],
  dark_oak_trapdoor: ["minecraft:dark_oak_trapdoor", "Dark oak trapdoor", "#45311F", "trapdoor"],
  iron_trapdoor: ["minecraft:iron_trapdoor", "Iron trapdoor", "#C9C9C9", "trapdoor"],
  // Thin blocks that connect to their neighbors on their own.
  oak_fence: ["minecraft:oak_fence", "Oak fence", "#B48B57", "thin"],
  spruce_fence: ["minecraft:spruce_fence", "Spruce fence", "#7A5A36", "thin"],
  dark_oak_fence: ["minecraft:dark_oak_fence", "Dark oak fence", "#4C3726", "thin"],
  cobble_wall: ["minecraft:cobblestone_wall", "Cobblestone wall", "#6E7275", "thin"],
  stone_wall: ["minecraft:stone_brick_wall", "Stone brick wall", "#8D9093", "thin"],
  glass_pane: ["minecraft:glass_pane", "Glass pane", "#A9DCE8", "thin"],
  iron_bars: ["minecraft:iron_bars", "Iron bars", "#A8A8A8", "thin"],
  chain: ["minecraft:iron_chain", "Chain", "#5A5F66", "axis"],
  // Light.
  lamp: ["minecraft:lantern", "Lantern", "#E9B04A", "lantern"],
  soul_lamp: ["minecraft:soul_lantern", "Soul lantern", "#6FD3DF", "lantern"],
  torch: ["minecraft:torch", "Torch", "#F2C34E", "detail"],
  candle: ["minecraft:candle[lit=true]", "Candle", "#EFE3C2", "detail"],
  campfire: ["minecraft:campfire", "Campfire", "#D9762B", "facing"],
  // Furniture-ish blocks.
  chest: ["minecraft:chest", "Chest", "#A0702E", "facing"],
  barrel: ["minecraft:barrel", "Barrel", "#7D5A33", "facing"],
  furnace: ["minecraft:furnace", "Furnace", "#6E6E6E", "facing"],
  smoker: ["minecraft:smoker", "Smoker", "#5B5550", "facing"],
  anvil: ["minecraft:anvil", "Anvil", "#4A4A4A", "facing"],
  bookshelf: ["minecraft:bookshelf", "Bookshelf", "#8A6A3F"],
  crafting_table: ["minecraft:crafting_table", "Crafting table", "#9A7044"],
  cauldron: ["minecraft:cauldron", "Cauldron", "#3E3E42", "detail"],
  plate: ["minecraft:oak_pressure_plate", "Oak pressure plate", "#B48B57", "carpet"],
  flower_pot: ["minecraft:flower_pot", "Flower pot", "#8E4E33", "detail"],
  potted_fern: ["minecraft:potted_fern", "Potted fern", "#5C8A3A", "detail"],
  potted_rose: ["minecraft:potted_poppy", "Potted poppy", "#C7332B", "detail"],
  potted_tulip: ["minecraft:potted_orange_tulip", "Potted tulip", "#E3812F", "detail"],
  potted_bush: ["minecraft:potted_azalea_bush", "Potted azalea", "#6D8F3B", "detail"],
  // Carpets.
  red_carpet: ["minecraft:red_carpet", "Red carpet", "#A12722", "carpet"],
  white_carpet: ["minecraft:white_carpet", "White carpet", "#E9ECEC", "carpet"],
  blue_carpet: ["minecraft:blue_carpet", "Blue carpet", "#35399D", "carpet"],
  green_carpet: ["minecraft:green_carpet", "Green carpet", "#546D1B", "carpet"],
  yellow_carpet: ["minecraft:yellow_carpet", "Yellow carpet", "#F8C527", "carpet"],
  brown_carpet: ["minecraft:brown_carpet", "Brown carpet", "#724728", "carpet"],
  black_carpet: ["minecraft:black_carpet", "Black carpet", "#141519", "carpet"],
  purple_carpet: ["minecraft:purple_carpet", "Purple carpet", "#7A2AAC", "carpet"],
  gray_carpet: ["minecraft:gray_carpet", "Gray carpet", "#3E4447", "carpet"],
  // Beds (two blocks long; facing points from the foot to the head). Usually placed by the bed kit.
  red_bed: ["minecraft:red_bed", "Red bed", "#A12722", "bed"],
  white_bed: ["minecraft:white_bed", "White bed", "#E9ECEC", "bed"],
  blue_bed: ["minecraft:blue_bed", "Blue bed", "#35399D", "bed"],
  green_bed: ["minecraft:green_bed", "Green bed", "#546D1B", "bed"],
  yellow_bed: ["minecraft:yellow_bed", "Yellow bed", "#F8C527", "bed"],
  purple_bed: ["minecraft:purple_bed", "Purple bed", "#7A2AAC", "bed"],

  // ---- Extended palette (verified on 26.3) ----
  // Masonry and natural textures.
  mossy_stone: ["minecraft:mossy_stone_bricks", "Mossy stone bricks", "#6F7A5E"],
  cracked_stone: ["minecraft:cracked_stone_bricks", "Cracked stone bricks", "#85837F"],
  chiseled_stone: ["minecraft:chiseled_stone_bricks", "Chiseled stone bricks", "#8B8A87"],
  smooth_stone: ["minecraft:smooth_stone", "Smooth stone", "#9E9E9E"],
  mossy_cobble: ["minecraft:mossy_cobblestone", "Mossy cobblestone", "#6E7B61"],
  granite: ["minecraft:polished_granite", "Polished granite", "#9A6A56"],
  diorite: ["minecraft:polished_diorite", "Polished diorite", "#C3C3C5"],
  calcite: ["minecraft:calcite", "Calcite", "#DFE0DC"],
  tuff_bricks: ["minecraft:tuff_bricks", "Tuff bricks", "#626A63"],
  polished_tuff: ["minecraft:polished_tuff", "Polished tuff", "#646A64"],
  mud_bricks: ["minecraft:mud_bricks", "Mud bricks", "#8A6A4F"],
  blackstone_bricks: ["minecraft:polished_blackstone_bricks", "Polished blackstone bricks", "#302A30"],
  deepslate_tiles: ["minecraft:deepslate_tiles", "Deepslate tiles", "#36363A"],
  polished_deepslate: ["minecraft:polished_deepslate", "Polished deepslate", "#48484A"],
  purpur: ["minecraft:purpur_block", "Purpur block", "#A97DA9"],
  red_sand: ["minecraft:cut_red_sandstone", "Cut red sandstone", "#B65F22"],
  smooth_quartz: ["minecraft:smooth_quartz", "Smooth quartz", "#EBE5DE"],
  resin_bricks: ["minecraft:resin_bricks", "Resin bricks", "#D9622B"],
  podzol: ["minecraft:podzol", "Podzol", "#5B3F1B"],
  dirt_path: ["minecraft:dirt_path", "Dirt path", "#947A41"],
  mud: ["minecraft:mud", "Mud", "#3C3A3E"],
  grass_block: ["minecraft:grass_block", "Grass block", "#7AA34B"],
  dripstone: ["minecraft:dripstone_block", "Dripstone block", "#876B5E"],
  amethyst: ["minecraft:amethyst_block", "Amethyst block", "#8662BF"],
  crying_obsidian: ["minecraft:crying_obsidian", "Crying obsidian", "#2A0F4A"],
  pumpkin: ["minecraft:pumpkin", "Pumpkin", "#C67518"],
  shroomlight: ["minecraft:shroomlight", "Shroomlight", "#F19A4C"],
  cut_copper: ["minecraft:waxed_cut_copper", "Cut copper", "#BF6B50"],
  weathered_copper: ["minecraft:waxed_weathered_copper", "Weathered copper", "#6C9A6E"],
  quartz_pillar: ["minecraft:quartz_pillar", "Quartz pillar", "#EBE6DD", "axis"],
  basalt: ["minecraft:polished_basalt", "Polished basalt", "#58585C", "axis"],
  bone: ["minecraft:bone_block", "Bone block", "#E1DDC9", "axis"],
  ochre_light: ["minecraft:ochre_froglight", "Ochre froglight", "#F5E4A3", "axis"],
  pearl_light: ["minecraft:pearlescent_froglight", "Pearlescent froglight", "#F2E6EE", "axis"],
  // Terracotta colors.
  white_terracotta: ["minecraft:white_terracotta", "White terracotta", "#D1B2A1"],
  orange_terracotta: ["minecraft:orange_terracotta", "Orange terracotta", "#A15325"],
  red_terracotta: ["minecraft:red_terracotta", "Red terracotta", "#8F3D2E"],
  brown_terracotta: ["minecraft:brown_terracotta", "Brown terracotta", "#4D3323"],
  yellow_terracotta: ["minecraft:yellow_terracotta", "Yellow terracotta", "#BA8523"],
  cyan_terracotta: ["minecraft:cyan_terracotta", "Cyan terracotta", "#565B5B"],
  // More woods: planks, logs (axis), stripped logs (axis).
  cherry: ["minecraft:cherry_planks", "Cherry planks", "#E4B6AE"],
  mangrove: ["minecraft:mangrove_planks", "Mangrove planks", "#773731"],
  jungle: ["minecraft:jungle_planks", "Jungle planks", "#A07350"],
  pale_oak: ["minecraft:pale_oak_planks", "Pale oak planks", "#E4D8D6"],
  birch_log: ["minecraft:birch_log", "Birch log", "#D8D5CC", "axis"],
  dark_oak_log: ["minecraft:dark_oak_log", "Dark oak log", "#3C2E1A", "axis"],
  cherry_log: ["minecraft:cherry_log", "Cherry log", "#3A2028", "axis"],
  mangrove_log: ["minecraft:mangrove_log", "Mangrove log", "#554429", "axis"],
  jungle_log: ["minecraft:jungle_log", "Jungle log", "#554419", "axis"],
  stripped_oak: ["minecraft:stripped_oak_log", "Stripped oak log", "#B1905A", "axis"],
  stripped_spruce: ["minecraft:stripped_spruce_log", "Stripped spruce log", "#74593A", "axis"],
  stripped_dark_oak: ["minecraft:stripped_dark_oak_log", "Stripped dark oak log", "#60432A", "axis"],
  stripped_cherry: ["minecraft:stripped_cherry_log", "Stripped cherry log", "#D7919B", "axis"],
  // Birch, cherry and mangrove sets (furniture kits can use these woods too).
  birch_stairs: ["minecraft:birch_stairs", "Birch stairs", "#D9C98F", "stairs"],
  birch_slab: ["minecraft:birch_slab", "Birch slab", "#D9C98F", "slab"],
  birch_fence: ["minecraft:birch_fence", "Birch fence", "#D9C98F", "thin"],
  birch_door: ["minecraft:birch_door", "Birch door", "#D6C990", "door"],
  birch_trapdoor: ["minecraft:birch_trapdoor", "Birch trapdoor", "#D6C990", "trapdoor"],
  cherry_stairs: ["minecraft:cherry_stairs", "Cherry stairs", "#E4B6AE", "stairs"],
  cherry_slab: ["minecraft:cherry_slab", "Cherry slab", "#E4B6AE", "slab"],
  cherry_fence: ["minecraft:cherry_fence", "Cherry fence", "#E4B6AE", "thin"],
  cherry_door: ["minecraft:cherry_door", "Cherry door", "#E2B3AB", "door"],
  cherry_trapdoor: ["minecraft:cherry_trapdoor", "Cherry trapdoor", "#E2B3AB", "trapdoor"],
  mangrove_stairs: ["minecraft:mangrove_stairs", "Mangrove stairs", "#773731", "stairs"],
  mangrove_slab: ["minecraft:mangrove_slab", "Mangrove slab", "#773731", "slab"],
  mangrove_fence: ["minecraft:mangrove_fence", "Mangrove fence", "#773731", "thin"],
  mangrove_door: ["minecraft:mangrove_door", "Mangrove door", "#703430", "door"],
  mangrove_trapdoor: ["minecraft:mangrove_trapdoor", "Mangrove trapdoor", "#703430", "trapdoor"],
  // Stairs, slabs and walls for the masonry.
  mossy_stone_stairs: ["minecraft:mossy_stone_brick_stairs", "Mossy stone brick stairs", "#6F7A5E", "stairs"],
  deepslate_tile_stairs: ["minecraft:deepslate_tile_stairs", "Deepslate tile stairs", "#36363A", "stairs"],
  mud_brick_stairs: ["minecraft:mud_brick_stairs", "Mud brick stairs", "#8A6A4F", "stairs"],
  blackstone_stairs: ["minecraft:polished_blackstone_brick_stairs", "Blackstone brick stairs", "#302A30", "stairs"],
  tuff_stairs: ["minecraft:tuff_brick_stairs", "Tuff brick stairs", "#626A63", "stairs"],
  red_sand_stairs: ["minecraft:red_sandstone_stairs", "Red sandstone stairs", "#B65F22", "stairs"],
  andesite_stairs: ["minecraft:polished_andesite_stairs", "Andesite stairs", "#9A9C9C", "stairs"],
  copper_stairs: ["minecraft:waxed_cut_copper_stairs", "Cut copper stairs", "#BF6B50", "stairs"],
  mossy_stone_slab: ["minecraft:mossy_stone_brick_slab", "Mossy stone brick slab", "#6F7A5E", "slab"],
  deepslate_tile_slab: ["minecraft:deepslate_tile_slab", "Deepslate tile slab", "#36363A", "slab"],
  mud_brick_slab: ["minecraft:mud_brick_slab", "Mud brick slab", "#8A6A4F", "slab"],
  blackstone_slab: ["minecraft:polished_blackstone_brick_slab", "Blackstone brick slab", "#302A30", "slab"],
  tuff_slab: ["minecraft:tuff_brick_slab", "Tuff brick slab", "#626A63", "slab"],
  red_sand_slab: ["minecraft:cut_red_sandstone_slab", "Cut red sandstone slab", "#B65F22", "slab"],
  andesite_slab: ["minecraft:polished_andesite_slab", "Andesite slab", "#9A9C9C", "slab"],
  copper_slab: ["minecraft:waxed_cut_copper_slab", "Cut copper slab", "#BF6B50", "slab"],
  mossy_stone_wall: ["minecraft:mossy_stone_brick_wall", "Mossy stone brick wall", "#6F7A5E", "thin"],
  deepslate_wall: ["minecraft:deepslate_brick_wall", "Deepslate brick wall", "#4A4B50", "thin"],
  blackstone_wall: ["minecraft:polished_blackstone_brick_wall", "Blackstone brick wall", "#302A30", "thin"],
  mud_brick_wall: ["minecraft:mud_brick_wall", "Mud brick wall", "#8A6A4F", "thin"],
  brick_wall: ["minecraft:brick_wall", "Brick wall", "#9C4733", "thin"],
  tuff_wall: ["minecraft:tuff_brick_wall", "Tuff brick wall", "#626A63", "thin"],
  nether_fence: ["minecraft:nether_brick_fence", "Nether brick fence", "#3B1D22", "thin"],
  light_blue_pane: ["minecraft:light_blue_stained_glass_pane", "Light blue stained glass pane", "#6FA8DC", "thin"],
  yellow_pane: ["minecraft:yellow_stained_glass_pane", "Yellow stained glass pane", "#E5E533", "thin"],
  // More leaves (never decay).
  spruce_leaves: ["minecraft:spruce_leaves[persistent=true]", "Spruce leaves", "#3F5F3F"],
  birch_leaves: ["minecraft:birch_leaves[persistent=true]", "Birch leaves", "#5F8A3E"],
  dark_oak_leaves: ["minecraft:dark_oak_leaves[persistent=true]", "Dark oak leaves", "#3E6B23"],
  cherry_leaves: ["minecraft:cherry_leaves[persistent=true]", "Cherry leaves", "#E8A8C4"],
  azalea_leaves: ["minecraft:azalea_leaves[persistent=true]", "Azalea leaves", "#5A7A2C"],
  jungle_leaves: ["minecraft:jungle_leaves[persistent=true]", "Jungle leaves", "#3E8F2A"],
  // Plants and pots.
  poppy: ["minecraft:poppy", "Poppy", "#C7332B", "detail"],
  dandelion: ["minecraft:dandelion", "Dandelion", "#F2D33A", "detail"],
  cornflower: ["minecraft:cornflower", "Cornflower", "#4A6EE0", "detail"],
  allium: ["minecraft:allium", "Allium", "#B57AE0", "detail"],
  oxeye_daisy: ["minecraft:oxeye_daisy", "Oxeye daisy", "#E8E8D8", "detail"],
  short_grass: ["minecraft:short_grass", "Short grass", "#6F9A3E", "detail"],
  fern: ["minecraft:fern", "Fern", "#5C8A3A", "detail"],
  potted_cactus: ["minecraft:potted_cactus", "Potted cactus", "#5F8A3A", "detail"],
  potted_bamboo: ["minecraft:potted_bamboo", "Potted bamboo", "#6EA03A", "detail"],
  potted_white_tulip: ["minecraft:potted_white_tulip", "Potted white tulip", "#E3E7E0", "detail"],
  // Workshops, magic and decor.
  lectern: ["minecraft:lectern", "Lectern", "#9E7A4C", "facing"],
  brewing_stand: ["minecraft:brewing_stand", "Brewing stand", "#7A6A50", "detail"],
  enchanting_table: ["minecraft:enchanting_table", "Enchanting table", "#7A2B33", "detail"],
  grindstone: ["minecraft:grindstone[face=floor]", "Grindstone", "#8A8A8A", "facing"],
  stonecutter: ["minecraft:stonecutter", "Stonecutter", "#7A7A7A", "facing"],
  loom: ["minecraft:loom", "Loom", "#B79A72", "facing"],
  beehive: ["minecraft:beehive", "Beehive", "#C9A35A", "facing"],
  decorated_pot: ["minecraft:decorated_pot", "Decorated pot", "#9A5A40", "facing"],
  jack_o_lantern: ["minecraft:jack_o_lantern", "Jack o'lantern", "#E09B2B", "facing"],
  smithing_table: ["minecraft:smithing_table", "Smithing table", "#3A3A44"],
  end_rod: ["minecraft:end_rod", "End rod (glowing rod)", "#EDE6DA", "detail"],
  copper_lamp: ["minecraft:copper_lantern", "Copper lantern", "#6FBF8E", "lantern"],
  // More carpets.
  orange_carpet: ["minecraft:orange_carpet", "Orange carpet", "#F07613", "carpet"],
  light_blue_carpet: ["minecraft:light_blue_carpet", "Light blue carpet", "#3AAFD9", "carpet"],
  cyan_carpet: ["minecraft:cyan_carpet", "Cyan carpet", "#158991", "carpet"],
  light_gray_carpet: ["minecraft:light_gray_carpet", "Light gray carpet", "#8E8E86", "carpet"],
  lime_carpet: ["minecraft:lime_carpet", "Lime carpet", "#70B919", "carpet"],
} as const satisfies Record<string, Entry>;

export type BlockId = keyof typeof BLOCKS;

export const BLOCK_IDS = Object.keys(BLOCKS) as BlockId[];

export function isBlockId(id: string): id is BlockId {
  return Object.hasOwn(BLOCKS, id);
}

const entry = (id: BlockId) => BLOCKS[id] as Entry;
/** The base Minecraft id (with any fixed states, like persistent leaves), before facing etc. */
export const mcId = (id: BlockId) => entry(id)[0];
export const label = (id: BlockId) => entry(id)[1];
export const color = (id: BlockId) => entry(id)[2];
export const kindOf = (id: BlockId): Kind => entry(id)[3] ?? "full";
/** Full cubes hide what's behind them and hold water; detail blocks don't. */
export const isFull = (id: BlockId) => kindOf(id) === "full";

// ---- States -------------------------------------------------------------------------------------------------
// One byte per cell: facing (bits 0-1), half (2-3), open (4), hanging (5), axis (6-7).
// Facing is relative to the build, in the order a quarter turn advances: 0 front (+z), 1 left (-x), 2 back (-z),
// 3 right (+x). Half: stairs/trapdoors 0 bottom 1 top; slabs 0 bottom 1 top 2 double; doors 0 lower 1 upper;
// beds 0 foot 1 head. Axis: 0 y, 1 x, 2 z.

export const FACINGS = ["front", "left", "back", "right"] as const;
export type Facing = (typeof FACINGS)[number];

export interface State { facing: number; half: number; open: boolean; hanging: boolean; axis: number }

export const encodeState = (s: Partial<State>) =>
  ((s.facing ?? 0) & 3) | (((s.half ?? 0) & 3) << 2) | ((s.open ? 1 : 0) << 4) | ((s.hanging ? 1 : 0) << 5) | (((s.axis ?? 0) & 3) << 6);

export const decodeState = (b: number): State =>
  ({ facing: b & 3, half: (b >> 2) & 3, open: !!((b >> 4) & 1), hanging: !!((b >> 5) & 1), axis: (b >> 6) & 3 });

/** Which state keys a kind accepts. */
const KEYS: Record<Kind, (keyof State)[]> = {
  full: [], thin: [], detail: [], carpet: [],
  stairs: ["facing", "half"], slab: ["half"], door: ["facing", "open"], trapdoor: ["facing", "half", "open"],
  axis: ["axis"], lantern: ["hanging"], facing: ["facing"], bed: ["facing"],
};
export const stateKeys = (id: BlockId) => KEYS[kindOf(id)];

/**
 * Read state fields from an op ({facing:"left", half:"top", open:true, hanging:true, axis:"x"}) for a block.
 * Returns the state byte and how many fields were invalid for this block (they're ignored).
 */
export function parseState(id: BlockId, o: Record<string, unknown>): { state: number; invalid: number } {
  const s: Partial<State> = {};
  let invalid = 0;
  const keys = stateKeys(id);
  const take = (k: keyof State, ok: boolean, apply: () => void) => {
    if (o[k] === undefined) return;
    if (keys.includes(k) && ok) apply(); else invalid++;
  };
  const f = FACINGS.indexOf(String(o.facing ?? "").toLowerCase() as Facing);
  take("facing", f >= 0, () => { s.facing = f; });
  const half = String(o.half ?? "").toLowerCase();
  const halves = kindOf(id) === "slab" ? ["bottom", "top", "double"] : ["bottom", "top"];
  take("half", halves.includes(half), () => { s.half = halves.indexOf(half); });
  take("open", typeof o.open === "boolean", () => { s.open = o.open as boolean; });
  take("hanging", typeof o.hanging === "boolean", () => { s.hanging = o.hanging as boolean; });
  const axis = ["y", "x", "z"].indexOf(String(o.axis ?? "").toLowerCase());
  take("axis", axis >= 0, () => { s.axis = axis; });
  return { state: encodeState(s), invalid };
}

/** Turn a state by quarter turns (facing advances, x/z axes swap on odd turns). */
export function turnState(b: number, quarters: number): number {
  const q = ((quarters % 4) + 4) % 4;
  if (!q) return b;
  const s = decodeState(b);
  return encodeState({ ...s, facing: (s.facing + q) % 4, axis: q % 2 && s.axis ? 3 - s.axis : s.axis });
}

// World facings in the same order: local front (+z) with no turn is south.
const CARDINAL = ["south", "west", "north", "east"];

/**
 * The full Minecraft block string for a cell, after the build is turned by `rot` quarter turns.
 * e.g. ("oak_stairs", facing right + top, rot 0) -> minecraft:oak_stairs[facing=east,half=top]
 */
export function blockString(id: BlockId, state = 0, rot = 0): string {
  const base = mcId(id);
  const s = decodeState(turnState(state, rot));
  const facing = CARDINAL[s.facing];
  const props: string[] = [];
  switch (kindOf(id)) {
    case "stairs": props.push(`facing=${facing}`, `half=${s.half ? "top" : "bottom"}`); break;
    case "slab": props.push(`type=${["bottom", "top", "double", "bottom"][s.half]}`); break;
    case "door": props.push(`facing=${facing}`, `half=${s.half ? "upper" : "lower"}`, `open=${s.open}`, "hinge=left"); break;
    case "trapdoor": props.push(`facing=${facing}`, `half=${s.half ? "top" : "bottom"}`, `open=${s.open}`); break;
    case "axis": props.push(`axis=${["y", "x", "z", "y"][s.axis]}`); break;
    case "lantern": props.push(`hanging=${s.hanging}`); break;
    case "facing": props.push(`facing=${facing}`); break;
    case "bed": props.push(`facing=${facing}`, `part=${s.half ? "head" : "foot"}`); break;
  }
  if (!props.length) return base;
  return base.includes("[") ? base.replace("]", `,${props.join(",")}]`) : `${base}[${props.join(",")}]`;
}

/** Local unit step for a facing index (0 front +z, 1 left -x, 2 back -z, 3 right +x). */
export const STEP: readonly [number, number][] = [[0, 1], [-1, 0], [0, -1], [1, 0]];
