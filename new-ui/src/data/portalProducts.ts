export type PortalProduct = {
  id: string;
  name: string;
  image: string;
  category: string;
  rating: number;
  reviews: string;
  location: string;
  price: number;
  sold: number;
  soldLabel: string;
  color: string;
  shipping: string;
  wishlisted: boolean;
};

export const portalProducts: PortalProduct[] = [
{ id: 'p1', name: 'Keychron x401K', image: "/bd719140-49ac-4fa1-81d2-cb09682cf1b3.jpg", category: 'Electronics', rating: 5, reviews: '1000+ Reviews', location: 'Lagos', price: 145000, sold: 1000, soldLabel: '1000+ Sold', color: 'Black', shipping: 'Regular', wishlisted: true },
{ id: 'p2', name: 'Ultra-Light Gaming Mouse', image: "/282ceb50-40b0-4917-8760-7349e15a8c19.jpg", category: 'Electronics', rating: 5, reviews: '10 Reviews', location: 'Abuja', price: 38500, sold: 135, soldLabel: '135 Sold', color: 'Black', shipping: 'Regular', wishlisted: false },
{ id: 'p3', name: 'Wireless Over-Ear Headphones', image: "/e7956140-af23-470d-926f-0d912c2b597e.jpg", category: 'Electronics', rating: 4, reviews: '3 Reviews', location: 'Port Harcourt', price: 62000, sold: 5, soldLabel: '5 Sold', color: 'Black', shipping: 'Regular', wishlisted: false },
{ id: 'p4', name: 'Multi-Platform Game Controller', image: "/b8517aad-930f-4b7e-94f9-2a9d2e2c9476.jpg", category: 'Electronics', rating: 3, reviews: '150 Reviews', location: 'Ibadan', price: 165000, sold: 70, soldLabel: '70 Sold', color: 'Black', shipping: 'Regular', wishlisted: false },
{ id: 'p5', name: 'Premium Coiled Cable', image: "/c62286a3-76c0-4a86-840c-b46ccf204556.jpg", category: 'Electronics', rating: 4, reviews: '1 Review', location: 'Lagos', price: 85000, sold: 135, soldLabel: '135 Sold', color: 'Black', shipping: 'Regular', wishlisted: false },
{ id: 'p6', name: 'Ergonomic Wireless Mouse', image: "/ad7164ed-0e00-4573-8625-e9e7b612dc6a.jpg", category: 'Electronics', rating: 5, reviews: '9 Reviews', location: 'Kano', price: 232000, sold: 180, soldLabel: '180 Sold', color: 'Black', shipping: 'Regular', wishlisted: true },
{ id: 'p7', name: 'Compact USB Adapter', image: "/5cb9ebb2-f419-4289-87ac-af012ad0aed6.jpg", category: 'Electronics', rating: 5, reviews: '131 Reviews', location: 'Enugu', price: 18500, sold: 150, soldLabel: '150 Sold', color: 'Black', shipping: 'Regular', wishlisted: false },
{ id: 'p8', name: 'Protective Travel Case', image: "/19107363-70ca-430e-855e-9902f8251c9f.jpg", category: 'Electronics', rating: 4, reviews: '134 Reviews', location: 'Abuja', price: 27000, sold: 200, soldLabel: '200 Sold', color: 'Black', shipping: 'Regular', wishlisted: false },
{ id: 'p9', name: 'Rose Gold Smartwatch', image: "/2d850c5c-e91d-4b30-9558-50f9c52454f0.jpg", category: 'Electronics', rating: 4, reviews: '58 Reviews', location: 'Lagos', price: 289000, sold: 96, soldLabel: '96 Sold', color: 'Orange', shipping: 'Next Day', wishlisted: false },
{ id: 'p10', name: 'Wireless Earbuds Pro', image: "/66371c70-3d3a-4693-a11e-0bf1f010023a.jpg", category: 'Electronics', rating: 5, reviews: '412 Reviews', location: 'Benin City', price: 246000, sold: 640, soldLabel: '640 Sold', color: 'Blue', shipping: 'Instant', wishlisted: false }];


export const categories = ['Electronics', 'Fashion', 'Foods', 'Furniture', 'Tools'];

export const priceRanges = [
{ id: '0-50k', label: '₦0 – ₦50,000', min: 0, max: 50000 },
{ id: '50k-100k', label: '₦50,000 – ₦100,000', min: 50000, max: 100000 },
{ id: '100k-200k', label: '₦100,000 – ₦200,000', min: 100000, max: 200000 },
{ id: '200k+', label: 'Over ₦200,000', min: 200000, max: Number.POSITIVE_INFINITY }];


export const colorOptions = [
{ name: 'Red', hex: '#e5352b' },
{ name: 'Blue', hex: '#1ba7d6' },
{ name: 'Orange', hex: '#f07a12' },
{ name: 'Black', hex: '#111111' }];


export const ratingOptions = [5, 4, 3, 2, 1];

export const shippingOptions = ['Regular', 'Economic', 'Next Day', 'Instant'];