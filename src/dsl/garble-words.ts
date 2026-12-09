/**
 * Words for `garble.ts`. The curated list is tried first: plausible words (animals, places,
 * nature, food, objects) so a garbled diagram still reads like one. `garble-dict.ts`, generated
 * from a dictionary by `scripts/garble-words.mjs`, is the second rung.
 */

const CURATED = `
ox elk emu yak owl ant bee cat dog eel fox hen jay koi pig ram ray yew elm oak ash bay sea sun sky ice fen
bog cay dew fir gem hay ivy jam kelp leaf lily lime mole moth newt orca puma seal swan toad wolf wren lark
crab dove duck fawn frog goat hare hawk ibex kite lynx mink mule pony rook slug tern vole wasp yeti zebu
bear bison boar buck calf clam colt coot crow deer gull ibis lamb lion loon mare mice moose pike
rose sage fern moss reed pine plum pear kiwi corn bean rice oats milk cake bread lake pond cove dune
hill isle glen moor peak vale cape rock sand reef tide wave rain snow mist fog gale hail star moon
comet nova dawn dusk noon iron gold zinc jade ruby opal onyx salt clay sail mast oar rope anchor
otter heron eagle raven robin finch quail egret crane stork goose swift snipe macaw parrot pigeon
badger beaver ferret marten weasel walrus turtle lizard gecko iguana python cobra viper adder
salmon trout perch carp bream shark whale squid prawn oyster mussel urchin coral sponge lobster
tiger panda koala camel llama alpaca hippo rhino zebra sloth lemur gibbon baboon
meadow valley canyon glacier harbor island forest desert prairie tundra marsh delta fjord lagoon
river brook creek stream ridge summit cliff bluff mesa butte grove orchard garden pasture field
maple cedar birch willow aspen alder hazel holly laurel spruce cypress juniper poplar sycamore
apple peach mango melon lemon olive grape cherry berry banana papaya guava quince fig
carrot potato tomato pepper onion garlic radish turnip celery lettuce spinach cabbage pumpkin
butter cheese honey syrup pasta noodle muffin waffle bagel pretzel biscuit cookie
violet indigo amber ivory ebony scarlet crimson cobalt saffron bronze copper silver
lantern compass kettle barrel basket bucket candle ladder pillow saddle wagon bridge
castle tower cabin cottage village hamlet market bazaar temple chapel abbey palace
paris tokyo cairo lima oslo rome perth quito dakar hanoi seoul delhi dublin vienna prague
berlin madrid lisbon athens nairobi bogota havana manila jakarta sydney toronto boston denver
austin dallas phoenix seattle portland chicago detroit memphis orlando atlanta houston
kansas oregon nevada alaska hawaii dakota montana vermont georgia florida arizona alabama
sahara gobi andes alps atlas ural congo nile amazon danube rhine volga yukon mekong
walk jump swim fly hop dig sing bake cook fold sew knit pour stir sort pack
carry gather harvest wander travel paddle sketch whistle gallop trot glide drift float hover
plant polish paint frame carve weave spin brew grind sift chop slice
pebble marble granite quartz basalt slate cobble boulder gravel
sparrow pelican penguin peacock flamingo albatross cormorant kingfisher woodpecker hummingbird
hedgehog porcupine armadillo chipmunk squirrel kangaroo platypus wombat wallaby antelope gazelle
butterfly dragonfly grasshopper ladybug firefly caterpillar centipede scorpion tarantula
dolphin narwhal manatee seahorse starfish jellyfish anemone barnacle stingray swordfish
mountain waterfall riverbank seashore coastline peninsula archipelago rainforest woodland
grassland highland lowland farmland heathland marshland parkland meadowland moorland
blossom thistle clover daisy tulip orchid lotus poppy iris aster dahlia peony lilac jasmine
sunflower lavender rosemary marigold primrose bluebell foxglove snowdrop buttercup
pinecone acorn chestnut walnut almond cashew peanut hazelnut pistachio coconut
teapot saucer ladle spoon fork plate bowl jug mug cup pan pot lid jar tin bag hat cap
scarf glove boot shoe sock coat cloak vest belt ring comb brush mirror lamp desk chair stool
bench shelf drawer closet window door gate fence porch attic cellar garage barn shed
canoe kayak raft yacht ferry barge schooner galleon tugboat steamer trawler dinghy
train tram bus van cart sled bike drum harp lute horn flute oboe cello piano banjo
fiddle bugle cymbal tuba organ zither violin guitar trumpet clarinet bassoon trombone
`;

/** The curated words, lowercase, once each. */
export const CURATED_WORDS: readonly string[] = [
  ...new Set(CURATED.split(/\s+/).filter(w => /^[a-z]+$/.test(w))),
];

/** Words that carry no meaning of their own; kept so a garbled sentence still reads as one. */
export const STOPWORDS: ReadonlySet<string> = new Set(
  `a an the of to in on at by for from with into onto over under and or nor but if then else when
  while as is are was were be been being it its this that these those not no all any each every per
  via out up down off than so too also only just`.split(/\s+/),
);

/**
 * Code and query keywords. Code bodies, table types and `match=` patterns keep them, so code
 * still reads as code; labels do not. Compared in lowercase.
 */
export const KEYWORDS: ReadonlySet<string> = new Set(
  `function return const let var if else for while do switch case break continue new class extends
  import export from default async await yield try catch finally throw typeof instanceof in of void
  null undefined true false this super static public private protected interface type enum implements
  def lambda pass none self elif with as raise except global nonlocal assert del is not and or
  fn pub mut impl struct trait use mod crate match loop where func go chan defer package range map
  select join left right inner outer on group by order having limit offset union all
  insert into values update set delete create table index primary key foreign references
  unique distinct count sum avg min max when then end like between exists
  int integer bigint smallint text varchar char boolean bool date time timestamp timestamptz uuid
  json jsonb float double decimal numeric serial string number object array any unknown never
  promise get post put patch head options http https api url id pk fk uk nn`.split(/\s+/),
);

/**
 * Words a replacement never takes: the source's own syntax and the names it makes for objects
 * that have none (`slide.text1`, `slide.diagram`, `row.fk`), so a renamed id never meets one.
 */
export const RESERVED: ReadonlySet<string> = new Set(
  `root diagram text stat quote table image fk all auto none node group edge layout`.split(/\s+/),
);
