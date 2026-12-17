/**
 * Seeds the catalogue, an admin account and storefront content with the same cars and
 * images the frontend shipped as static demo data. Safe to run repeatedly (upserts).
 *
 *   npm run db:seed
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import * as argon2 from 'argon2';
import { PrismaClient, type OptionGroup } from '../src/generated/prisma/client';

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });

const slug = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
/** Placeholder exchange rate for seed prices only; admins set real BDT prices per product. */
const toBdt = (usd: number) => Math.round((usd * 122) / 1000) * 1000;

const OPTIONS: Record<OptionGroup, (string | { name: string; colorHex?: string; logoUrl?: string; logoScale?: number })[]> = {
  BRAND: [
    { name: 'Toyota', logoUrl: '/images/brands/toyota.png', logoScale: 0.73 },
    { name: 'Tesla', logoUrl: '/images/brands/tesla.png', logoScale: 1.16 },
    { name: 'Audi', logoUrl: '/images/brands/audi.png', logoScale: 0.72 },
    { name: 'BMW', logoUrl: '/images/brands/bmw.png', logoScale: 1.15 },
    { name: 'Honda', logoUrl: '/images/brands/honda.png', logoScale: 0.75 },
    { name: 'Ford', logoUrl: '/images/brands/ford.png', logoScale: 0.73 },
    { name: 'Hyundai', logoUrl: '/images/brands/hyundai.png', logoScale: 0.74 },
    { name: 'Mercedes-Benz', logoUrl: '/images/brands/mercedes-benz.png', logoScale: 0.82 },
    'Mazda',
  ],
  CATEGORY: ['Family', 'Luxury', 'Sports', 'Everyday'],
  BODY_TYPE: ['Sedan', 'SUV', 'Hatchback', 'Coupe', 'Convertible'],
  FUEL_TYPE: ['Petrol', 'Diesel', 'Hybrid', 'Electric', 'Plug-in Hybrid'],
  TRANSMISSION: ['Automatic', 'Manual', 'CVT', 'DCT'],
  CONDITION: ['New', 'Used', 'Reconditioned'],
  COLOR: [
    { name: 'White', colorHex: '#f4f4f3' },
    { name: 'Pearl White', colorHex: '#e4e6e8' },
    { name: 'Black', colorHex: '#202124' },
    { name: 'Midnight Black', colorHex: '#202329' },
    { name: 'Red', colorHex: '#bd2638' },
    { name: 'Race Red', colorHex: '#b62332' },
    { name: 'Tango Red', colorHex: '#b52b31' },
    { name: 'Silver', colorHex: '#b7bec8' },
    { name: 'Blue', colorHex: '#274e7a' },
  ],
  FEATURE: ['Sunroof', 'Parking camera', 'Leather seats', 'Navigation', 'Apple CarPlay', 'Heated seats'],
  WARRANTY: ['No warranty', 'Dealer warranty', 'Manufacturer warranty'],
  AVAILABILITY: ['Available', 'Reserved', 'Sold'],
};

const CARS = [
  { name: 'Toyota Camry Hybrid', model: 'Camry Hybrid', brand: 'Toyota', category: 'Family', body: 'Sedan', fuel: 'Hybrid', usd: 48500, was: 51500, year: 2024, mileage: 25000,
    description: 'Comfort for your daily drive, with room for every journey.', featured: true, explore: false,
    variants: [{ color: 'Pearl White', stock: 8, images: ['camry-hybrid-4.webp', 'camry-hybrid-1.webp'] }] },
  { name: 'BMW X5', model: 'X5', brand: 'BMW', category: 'Luxury', body: 'SUV', fuel: 'Petrol', usd: 125000, was: 132000, year: 2025, mileage: 40000,
    description: 'A spacious SUV with a confident presence on the road.', featured: true, explore: false,
    variants: [{ color: 'Black', stock: 3, images: ['bmw-x5-3.webp', 'bmw-x5-4.webp'] }] },
  { name: 'Tesla Model S', model: 'Model S', brand: 'Tesla', category: 'Luxury', body: 'Sedan', fuel: 'Electric', usd: 98000, was: 104000, year: 2025, mileage: 12000,
    description: 'Electric driving with a quiet cabin and a clean, modern design.', featured: true, explore: true,
    variants: [
      { color: 'Red', stock: 2, images: ['model-s-2.webp', 'tesla-interior.webp'] },
      { color: 'Silver', stock: 2, images: ['model-s-1.webp', 'tesla-interior.webp'] },
      { color: 'Midnight Black', stock: 1, images: ['model-s-4.webp', 'tesla-interior.webp'] },
    ] },
  { name: 'Honda Civic Turbo', model: 'Civic Turbo', brand: 'Honda', category: 'Everyday', body: 'Hatchback', fuel: 'Petrol', usd: 36500, was: 39000, year: 2024, mileage: 18000,
    description: 'A sporty everyday car with a lively character and practical comfort.', featured: true, explore: true,
    variants: [{ color: 'White', stock: 12, images: ['civic-turbo-1.webp', 'civic-turbo-2.webp'] }] },
  { name: 'Ford Mustang GT', model: 'Mustang GT', brand: 'Ford', category: 'Sports', body: 'Coupe', fuel: 'Petrol', usd: 89000, was: 94000, year: 2024, mileage: 15000,
    description: 'Classic coupe styling for the drives you look forward to.', featured: true, explore: false,
    variants: [{ color: 'Race Red', stock: 2, images: ['mustang-gt-2.webp', 'mustang-gt-4.webp'] }] },
  { name: 'Audi A4', model: 'A4', brand: 'Audi', category: 'Luxury', body: 'Sedan', fuel: 'Petrol', usd: 62000, was: 66000, year: 2025, mileage: 22000,
    description: 'Understated style and a comfortable cabin for your next chapter.', featured: true, explore: true,
    variants: [{ color: 'Tango Red', stock: 4, images: ['audi-a4-3.webp', 'audi-a4-2.webp'] }] },
  { name: 'Mazda CX-5', model: 'CX-5', brand: 'Mazda', category: 'Family', body: 'SUV', fuel: 'Petrol', usd: 46000, was: 49000, year: 2024, mileage: 30000,
    description: 'An SUV that makes room for family plans and weekend escapes.', featured: true, explore: true,
    variants: [{ color: 'Pearl White', stock: 5, images: ['mazda-cx-5-3.webp', 'mazda-cx-5-2.webp'] }] },
  { name: 'Hyundai Sonata', model: 'Sonata', brand: 'Hyundai', category: 'Everyday', body: 'Sedan', fuel: 'Petrol', usd: 39500, was: 42500, year: 2025, mileage: 16000,
    description: 'A relaxed sedan with the space and style for everyday life.', featured: true, explore: false,
    variants: [{ color: 'Black', stock: 7, images: ['hyundai-sonata-2.webp', 'hyundai-sonata-4.webp'] }] },
];

async function seedOptions() {
  const ids = new Map<string, string>();
  for (const [group, entries] of Object.entries(OPTIONS) as [OptionGroup, (typeof OPTIONS)[OptionGroup]][]) {
    for (const [index, entry] of entries.entries()) {
      const option = typeof entry === 'string' ? { name: entry } : entry;
      const saved = await prisma.catalogOption.upsert({
        where: { group_slug: { group, slug: slug(option.name) } },
        update: {},
        create: { group, name: option.name, slug: slug(option.name), sortOrder: index, ...option },
      });
      ids.set(`${group}:${option.name}`, saved.id);
    }
  }
  return (group: OptionGroup, name: string) => {
    const id = ids.get(`${group}:${name}`);
    if (!id) throw new Error(`Missing seed option ${group}:${name}`);
    return id;
  };
}

async function seedProducts(option: (group: OptionGroup, name: string) => string) {
  for (const [index, car] of CARS.entries()) {
    const productSlug = slug(car.name);
    if (await prisma.product.findUnique({ where: { slug: productSlug } })) continue;
    const sku = `AS-${String(index + 101).padStart(4, '0')}`;
    await prisma.product.create({
      data: {
        slug: productSlug,
        sku,
        name: car.name,
        model: car.model,
        status: 'PUBLISHED',
        publishedAt: new Date(Date.now() - (CARS.length - index) * 86_400_000),
        createdAt: new Date(Date.now() - (CARS.length - index) * 86_400_000),
        year: car.year,
        mileage: car.mileage,
        engineSize: '2.0 L',
        shortDescription: car.description,
        description: `${car.description}\n\nExplore a well-appointed cabin, practical features and a comfortable drive. Review the specifications and contact our team for details about this vehicle.`,
        tags: [slug(car.brand), slug(car.body)],
        priceUsd: car.usd,
        compareAtPriceUsd: car.was,
        priceBdt: toBdt(car.usd),
        compareAtPriceBdt: toBdt(car.was),
        isFeatured: car.featured,
        showInExplore: car.explore,
        totalStock: car.variants.reduce((sum, variant) => sum + variant.stock, 0),
        brandId: option('BRAND', car.brand),
        categoryId: option('CATEGORY', car.category),
        bodyTypeId: option('BODY_TYPE', car.body),
        fuelTypeId: option('FUEL_TYPE', car.fuel),
        transmissionId: option('TRANSMISSION', 'Automatic'),
        conditionId: option('CONDITION', 'New'),
        warrantyId: option('WARRANTY', 'Dealer warranty'),
        availabilityId: option('AVAILABILITY', 'Available'),
        features: { create: ['Parking camera', 'Apple CarPlay'].map((name) => ({ featureId: option('FEATURE', name) })) },
        variants: {
          create: car.variants.map((variant, order) => ({
            colorId: option('COLOR', variant.color),
            name: car.variants.length > 1 ? variant.color : 'Standard',
            sku: `${sku}-${slug(variant.color)}`,
            stock: variant.stock,
            isDefault: order === 0,
            sortOrder: order,
            images: {
              create: variant.images.map((file, imageOrder) => ({
                url: `/images/new-arrivals/${file}`,
                alt: `${car.name} in ${variant.color}`,
                sortOrder: imageOrder,
              })),
            },
          })),
        },
      },
    });
  }
}

async function seedContent() {
  if ((await prisma.heroSlide.count()) === 0) {
    await prisma.heroSlide.createMany({
      data: [
        { title: 'Find Your Next Car', subtitle: 'Your next car starts here', description: 'Explore cars that match your lifestyle and budget.',
          detail: 'Compare your options and choose your next drive.', imageUrl: '/images/hero/service-and-repair.jpg', imageAlt: 'A red sports car', sortOrder: 0 },
        { title: 'Drive Your Dream', subtitle: 'A car for every journey', description: 'From daily commutes to weekend getaways.',
          detail: 'Find the style, comfort, and performance you want.', imageUrl: '/images/hero/drive-your-dream.jpg',
          imageAlt: 'A black sports car overlooking mountains at sunset', sortOrder: 1 },
      ],
    });
  }
  if ((await prisma.promotion.count()) === 0) {
    await prisma.promotion.createMany({
      data: [
        { eyebrow: 'Selected car deals', title: 'Drive More.\nSpend Less.', description: 'Save up to $2,000 on selected cars.',
          imageUrl: '/images/hero/service-and-repair.jpg', imageAlt: 'A red sports car in a showroom', sortOrder: 0 },
        { eyebrow: 'Fresh arrivals', title: 'Your Next Car.\nYour Everyday Escape.', description: 'Find a drive that fits your lifestyle.',
          imageUrl: '/images/promotions/bmw-city.webp', imageAlt: 'A silver BMW sedan on a city road', sortOrder: 1 },
        { eyebrow: 'Room for every journey', title: 'More Space.\nMore Possibilities.', description: 'Explore our family SUV collection.',
          imageUrl: '/images/new-arrivals/mazda-cx-5-3.webp', imageAlt: 'A white Mazda CX-5 family SUV', sortOrder: 2, href: '/products?bodyType=suv' },
        { eyebrow: 'From $62,000', title: 'Premium Cars.\nExceptional Drives.', description: "Discover the car you've been looking for.",
          imageUrl: '/images/promotions/porsche-road.webp', imageAlt: 'A black Porsche sedan driving on a road', sortOrder: 3, href: '/products?category=luxury' },
      ],
    });
  }
  const mustang = await prisma.product.findUnique({ where: { slug: 'ford-mustang-gt' }, select: { id: true } });
  if (mustang && (await prisma.deal.count()) === 0) {
    await prisma.deal.create({
      data: { productId: mustang.id, priceUsd: 86500, priceBdt: toBdt(86500), endsAt: new Date('2027-03-13T23:59:59+06:00') },
    });
  }
  const settings = {
    newsletter: {
      title: 'Subscribe to Our Newsletter!',
      description: 'Be the first to hear about new arrivals, exclusive car offers and the latest updates.\nJoin our mailing list today!',
      backgroundImage: '/images/promotions/bmw-city.webp',
      buttonLabel: 'Subscribe now!',
    },
    cta: {
      title: "Let's Find Your Next Car Together",
      description:
        "Whether you're buying your first car or planning an upgrade, we're here to help. Share your budget, driving needs and preferences with our team, and we'll help you explore cars that fit your lifestyle.",
      image: '/images/hero/drive-your-dream.jpg',
      buttonLabel: 'Contact us',
      href: '/contact',
    },
  };
  for (const [key, value] of Object.entries(settings)) {
    await prisma.siteSetting.upsert({ where: { key }, update: {}, create: { key, value } });
  }
}

async function seedAdmin() {
  const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!email || !password) {
    console.warn('SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD not set: skipping admin account');
    return;
  }
  const passwordHash = await argon2.hash(password, { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 });
  await prisma.user.upsert({
    where: { email },
    update: {},
    create: { email, passwordHash, firstName: 'Store', lastName: 'Administrator', role: 'ADMIN' },
  });
}

async function main() {
  const option = await seedOptions();
  await seedProducts(option);
  await seedContent();
  await seedAdmin();
  console.log('Seed complete');
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
