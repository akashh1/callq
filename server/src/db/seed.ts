import { getPool } from './pool';
import { Call, CallAnalysis } from '../types';

/**
 * Seed the database with sample data for development
 * Run this manually if needed during development
 */
export async function seedDatabase(): Promise<void> {
  const pool = getPool();

  try {
    // Clear existing data
    await pool.query('DELETE FROM call_analysis');
    await pool.query('DELETE FROM calls');

    console.log('Database seeded successfully');
  } catch (error) {
    console.error('Error seeding database:', error);
    throw error;
  }
}

// Run if called directly
if (require.main === module) {
  seedDatabase()
    .then(() => {
      console.log('Seeding complete');
      process.exit(0);
    })
    .catch((error) => {
      console.error('Seeding failed:', error);
      process.exit(1);
    });
}
