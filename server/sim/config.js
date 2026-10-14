export const MODEL_VERSION = "1.1.0";

export const CATEGORIES = {
	pantry: "Pantry & Grocery",
	drinks: "Drinks",
	snacks: "Snacks & Confectionery",
	dairy: "Dairy & Chilled",
	fresh: "Fresh & Bakery",
	ready: "Ready to eat",
	household: "Household",
	personal: "Personal & Convenience",
};

const HOURS = Array.from({ length: 18 }, (_, i) => i + 6);

export default {
	modelVersion: MODEL_VERSION,

	store: {
		name: "Swanston St Autonomous Store",
		location: "Swanston Street / Melbourne Town Hall, Melbourne CBD",
		startDate: "2026-11-02",
		days: 60,
		hours: HOURS,
	},

	finance: {
		inventoryBudgetCents: 4_000_000,
		openingCashCents: 1_500_000,
	},

	traffic: {
		baseWeekdayVisits: 420,
		dayOfWeekFactors: [0.95, 1.0, 1.0, 1.05, 1.1, 0.85, 0.7],
		noiseSd: 0.07,
		wetDay: {
			probability: 0.3,
			trafficFactor: 0.9,
			productBoost: { "PER-06": 5, "RTE-07": 1.8 },
		},
		events: [
			{
				name: "Swanston St festival weekend (Town Hall precinct)",
				days: [27, 28],
				trafficFactor: 1.25,
				missionBoost: { grab: 1.6, late: 1.3 },
			},
		],
	},

	hourlyProfile: {
		weekday: [2, 6, 9, 6, 4, 5, 11, 10, 5, 4, 5, 8, 8, 6, 4, 3, 2, 2],
		weekend: [1, 2, 3, 4, 5, 7, 8, 8, 7, 7, 6, 6, 6, 5, 4, 3, 3, 2],
	},

	bands: [
		{ name: "morning", from: 6, to: 10 },
		{ name: "midday", from: 11, to: 14 },
		{ name: "afternoon", from: 15, to: 16 },
		{ name: "evening", from: 17, to: 20 },
		{ name: "late", from: 21, to: 23 },
	],

	missionMix: {
		weekday: {
			morning: {
				breakfast: 0.6,
				grab: 0.25,
				lunch: 0.05,
				dinner: 0.05,
				household: 0.05,
			},
			midday: {
				lunch: 0.6,
				grab: 0.25,
				breakfast: 0.05,
				dinner: 0.05,
				household: 0.05,
			},
			afternoon: {
				grab: 0.5,
				dinner: 0.2,
				household: 0.15,
				lunch: 0.1,
				breakfast: 0.05,
			},
			evening: { dinner: 0.5, grab: 0.25, household: 0.1, late: 0.1, lunch: 0.05 },
			late: { late: 0.6, grab: 0.25, dinner: 0.15 },
		},
		weekend: {
			morning: { breakfast: 0.45, grab: 0.25, household: 0.2, dinner: 0.1 },
			midday: { lunch: 0.45, grab: 0.3, household: 0.15, dinner: 0.1 },
			afternoon: { grab: 0.45, dinner: 0.25, household: 0.2, lunch: 0.1 },
			evening: { dinner: 0.45, grab: 0.3, late: 0.15, household: 0.1 },
			late: { late: 0.6, grab: 0.3, dinner: 0.1 },
		},
	},

	missions: {
		breakfast: {
			label: "Breakfast / coffee run",
			meanItems: 1.6,
			categories: {
				drinks: 0.35,
				fresh: 0.25,
				dairy: 0.2,
				snacks: 0.1,
				ready: 0.1,
			},
		},
		lunch: {
			label: "Lunch",
			meanItems: 2.2,
			categories: { ready: 0.45, drinks: 0.3, snacks: 0.15, fresh: 0.1 },
		},
		grab: {
			label: "Grab & go",
			meanItems: 1.4,
			categories: { drinks: 0.5, snacks: 0.45, personal: 0.05 },
		},
		dinner: {
			label: "Dinner / top-up",
			meanItems: 4.2,
			categories: {
				fresh: 0.25,
				pantry: 0.25,
				dairy: 0.2,
				ready: 0.1,
				drinks: 0.1,
				snacks: 0.05,
				household: 0.05,
			},
		},
		household: {
			label: "Household restock",
			meanItems: 3.2,
			categories: { household: 0.35, personal: 0.25, pantry: 0.25, dairy: 0.15 },
		},
		late: {
			label: "Late-night convenience",
			meanItems: 1.8,
			categories: {
				snacks: 0.35,
				drinks: 0.35,
				personal: 0.15,
				ready: 0.1,
				pantry: 0.05,
			},
		},
	},

	shopping: {
		multiBuy: { categories: ["drinks", "snacks"], probability: 0.15 },
		substituteProbability: 0.5,
		preferenceSd: 0.35,
	},
	opening: {
		shortLifeCoverDays: 2,
		chilledCoverDays: 4,
		ambientCoverDays: 21,
	},

	brain: {
		forecastWindowDays: 7,
		leadTimeDays: 1,
		policies: {
			shortLife: { maxShelfLifeDays: 7, orderUpToDays: 2, lowStockDays: 0.5 },
			chilled: {
				maxShelfLifeDays: 60,
				reorderPointDays: 2,
				orderUpToDays: 4,
				lowStockDays: 1,
			},
			ambient: { reorderPointDays: 3, orderUpToDays: 10, lowStockDays: 1.5 },
		},
		safetyFactor: {
			initial: 1.0,
			sellOutStep: 0.2,
			max: 1.6,
			writeOffStep: 0.2,
			min: 0.7,
			cooldownDays: 3,
		},
		slowMover: {
			minDaysElapsed: 14,
			coverDaysThreshold: 20,
			clearBelowCoverDays: 14,
			slowOrderUpToDays: 5,
			perishableWriteOffRate: 0.25,
		},
		lowCashThresholdCents: 200_000,
		priority: { soldOutA: 1, lowStockPerishable: 2, lowStockOther: 3, topUp: 4 },
	},
};
