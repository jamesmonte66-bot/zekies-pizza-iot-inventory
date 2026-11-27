
import {
  useEffect,
  useId,
  useMemo,
  useState,
} from "react";

import { onValue, ref } from "firebase/database";

import {
  CalendarDays,
  Printer,
  Download,
  RefreshCw,
  Package,
  AlertCircle,
} from "lucide-react";

import { database } from "../firebase";
import "./DailyStockTable.css";

// ======================================================
// CONFIGURATION
// ======================================================

const TIME_ZONE = "Asia/Manila";
const EPSILON = 0.001;

const HEADINGS = [
  "Items",
  "Unit",
  "Morning",
  "Evening",
  "Used",
  "Total",
];

// ======================================================
// DATE HELPERS
// ======================================================

const getDateKey = (date = new Date()) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  const getPart = (name) =>
    parts.find((part) => part.type === name)?.value;

  return `${getPart("year")}-${getPart("month")}-${getPart("day")}`;
};

const formatReportDate = (date) => {
  if (!date) return "Select a date";

  const timestamp = Date.parse(
    `${date}T00:00:00+08:00`
  );

  if (!Number.isFinite(timestamp)) {
    return "Invalid date";
  }

  return new Date(timestamp).toLocaleDateString(
    "en-PH",
    {
      timeZone: TIME_ZONE,
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    }
  );
};

// ======================================================
// NUMBER HELPERS
// ======================================================

const getNumber = (value) => {
  if (
    value === null ||
    value === undefined ||
    typeof value === "boolean" ||
    String(value).trim() === "" ||
    !Number.isFinite(Number(value))
  ) {
    return null;
  }

  return Number(value);
};

const roundQuantity = (value) => {
  if (
    value === null ||
    value === undefined ||
    !Number.isFinite(value)
  ) {
    return null;
  }

  const rounded = Number(value.toFixed(3));

  return Object.is(rounded, -0)
    ? 0
    : rounded;
};

const formatNumber = (value) => {
  if (
    value === null ||
    value === undefined
  ) {
    return "—";
  }

  return Number(value).toLocaleString("en-PH", {
    maximumFractionDigits: 3,
  });
};

// ======================================================
// TIMESTAMP DETECTION
// SUPPORT TRANSACTIONS AND INVENTORY
// ======================================================

const getTimestamp = (record) => {
  const values = [
    record.Timestamp,
    record.Updated,
  ];

  for (const value of values) {
    const numeric = getNumber(value);

    if (numeric !== null && numeric > 0) {
      const timestamp =
        numeric < 1000000000000
          ? numeric * 1000
          : numeric;

      if (
        Number.isFinite(
          new Date(timestamp).getTime()
        )
      ) {
        return timestamp;
      }
    }

    const text = String(value ?? "").trim();

    if (
      /(?:Z|[+-]\d{2}:\d{2})$/i.test(text)
    ) {
      const parsed = Date.parse(text);

      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }

  // Support ESP8266 text-based timestamps.

  const textValues = [
    record.TimestampText,
    record.UpdatedText,
  ];

  for (const value of textValues) {
    const text = String(value ?? "").trim();

    if (
      /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/
        .test(text)
    ) {
      const parsed = Date.parse(
        text.replace(" ", "T") + "+08:00"
      );

      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }

  return 0;
};

// ======================================================
// STOCK STATUS DETECTION
// ======================================================

const getStatus = (record) => {
  const status = String(
    record.Status ?? ""
  )
    .trim()
    .toUpperCase()
    .replace(/[^A-Z]/g, "");

  if (
    status === "STOCKIN" ||
    status === "IN"
  ) {
    return "STOCK IN";
  }

  if (
    status === "STOCKOUT" ||
    status === "OUT"
  ) {
    return "STOCK OUT";
  }

  if (
    status === "NOCHANGE"
  ) {
    return "NO CHANGE";
  }

  return "UNKNOWN";
};

// ======================================================
// PRODUCT IDENTIFICATION
// ======================================================

const normalizeText = (value) =>
  String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");

const normalizeUnit = (value) => {
  const unit = normalizeText(value);

  const aliases = {
    kilogram: "kg",
    kilograms: "kg",
    kgs: "kg",
    piece: "pcs",
    pieces: "pcs",
    pc: "pcs",
    packs: "pack",
    cases: "case",
    trays: "tray",
    cans: "can",
    liters: "liter",
    litres: "liter",
    litre: "liter",
    l: "liter",
  };

  return aliases[unit] || unit;
};

const getUID = (record) =>
  String(record.UID ?? "")
    .replace(/[^a-z0-9]/gi, "")
    .toUpperCase();

const sameProduct = (a, b) => {
  const firstUID = getUID(a);
  const secondUID = getUID(b);

  const firstName = normalizeText(a.Product);
  const secondName = normalizeText(b.Product);

  const firstUnit = normalizeUnit(a.Unit);
  const secondUnit = normalizeUnit(b.Unit);

  if (
    firstUID &&
    secondUID &&
    firstUID !== secondUID
  ) {
    return false;
  }

  if (
    firstName &&
    secondName &&
    firstName !== secondName
  ) {
    return false;
  }

  if (
    firstUnit &&
    secondUnit &&
    firstUnit !== secondUnit
  ) {
    return false;
  }

  if (
    firstUID &&
    secondUID &&
    firstUID === secondUID
  ) {
    return true;
  }

  return Boolean(
    firstName &&
    secondName &&
    firstName === secondName &&
    firstUnit &&
    secondUnit &&
    firstUnit === secondUnit
  );
};

// ======================================================
// QUANTITY DETECTION
// ======================================================

const getQuantity = (record) => {
  const status = getStatus(record);

  const previous = getNumber(
    record.PreviousQuantity
  );

  const final = getNumber(
    record.FinalQuantity
  );

  if (status === "NO CHANGE") {
    return 0;
  }

  if (status === "UNKNOWN") {
    return null;
  }

  // First priority: actual balance difference.

  if (
    previous !== null &&
    final !== null
  ) {
    if (previous < 0 || final < 0) {
      return null;
    }

    const difference = final - previous;

    if (
      status === "STOCK OUT" &&
      difference < 0
    ) {
      return Math.abs(difference);
    }

    if (
      status === "STOCK IN" &&
      difference > 0
    ) {
      return difference;
    }

    // Contradictory recorded balances.

    if (Math.abs(difference) > EPSILON) {
      return null;
    }

    // Equal balances do not establish
    // a successful stock movement.

    return null;
  }

  // Second priority: recorded movement fields.

  const candidates = [
    record.ChangeAmount,
    record.Difference,
    record.Quantity,
    record.MeasuredQuantity,
  ];

  for (const value of candidates) {
    const quantity = getNumber(value);

    if (
      quantity !== null &&
      Math.abs(quantity) > 0
    ) {
      return Math.abs(quantity);
    }
  }

  // Weight is not automatically converted
  // to pieces, packs, cases, or trays.

  return null;
};

// ======================================================
// SIGNED STOCK MOVEMENT
// ======================================================

const getMovement = (record) => {
  const status = getStatus(record);

  if (status === "NO CHANGE") {
    return 0;
  }

  const quantity = getQuantity(record);

  if (quantity === null) {
    return null;
  }

  if (status === "STOCK IN") {
    return quantity;
  }

  if (status === "STOCK OUT") {
    return -quantity;
  }

  return null;
};

// ======================================================
// READ FIREBASE RECORDS
// ======================================================

const readRecords = (snapshot) =>
  Object.entries(snapshot.val() || {})
    .filter(
      ([, record]) =>
        record &&
        typeof record === "object"
    )
    .map(([id, record]) => ({
      ...record,
      id,
    }));

// ======================================================
// INVENTORY RECORD AS TRANSACTION FALLBACK
// ======================================================

const createInventoryMovement = (product) => {
  const timestamp = getTimestamp(product);
  const status = getStatus(product);

  if (
    !timestamp ||
    (
      status !== "STOCK IN" &&
      status !== "STOCK OUT"
    )
  ) {
    return null;
  }

  const previous = getNumber(
    product.PreviousQuantity
  );

  const final = getNumber(
    product.Quantity
  );

  // Inventory.Quantity represents the
  // remaining balance, not the movement amount.

  return {
    id: `inventory-fallback-${product.id}`,

    Product: product.Product,

    UID: product.UID,

    Unit: product.Unit,

    Status: status,

    Timestamp: timestamp,

    PreviousQuantity: previous,

    FinalQuantity: final,

    ChangeAmount: product.ChangeAmount,

    Difference: product.Difference,

    Quantity: product.MeasuredQuantity,

    MeasuredQuantity: product.MeasuredQuantity,

    source: "Inventory",
  };
};

// ======================================================
// SECURITY HELPERS
// ======================================================

const escapeHTML = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const escapeCSV = (value) => {
  let text = String(value ?? "");

  if (
    typeof value === "string" &&
    /^\s*[=+\-@\t\r]/.test(text)
  ) {
    text = "'" + text;
  }

  return `"${text.replace(/"/g, '""')}"`;
};

// ======================================================
// BUILD DAILY INVENTORY
// ======================================================

function buildDailyRows(
  inventory,
  transactions,
  selectedDate,
  today
) {
  const start = Date.parse(
    `${selectedDate}T00:00:00+08:00`
  );

  const end = start + 86400000;

  let unmatched = 0;
  let invalidStockOut = 0;

  const products = inventory.map((product) => ({
    ...product,

    liveProduct: true,

    history: [],
  }));

  // ====================================================
  // MATCH TRANSACTIONS TO PRODUCTS
  // ====================================================

  for (const transaction of transactions) {
    const matches = products.filter(
      (product) =>
        sameProduct(product, transaction)
    );

    if (matches.length === 1) {
      matches[0].history.push(transaction);

      continue;
    }

    if (
      matches.length === 0 &&
      transaction.Product
    ) {
      products.push({
        id: `history-${transaction.id}`,

        Product: transaction.Product,

        UID: transaction.UID,

        Unit: transaction.Unit,

        liveProduct: false,

        history: [transaction],
      });

      continue;
    }

    const timestamp = getTimestamp(transaction);

    if (
      !timestamp ||
      (
        timestamp >= start &&
        timestamp < end
      )
    ) {
      unmatched++;
    }
  }

  // ====================================================
  // PROCESS EACH INVENTORY PRODUCT
  // ====================================================

  const rows = products.map((product) => {
    const history = [...product.history];

    let inventoryMovementAdded = false;
    let ambiguousFallback = false;

    // ==================================================
    // USE INVENTORY AS FALLBACK
    // ==================================================

    if (product.liveProduct) {
      const inventoryMovement =
        createInventoryMovement(product);

      if (inventoryMovement) {
        const inventoryTime =
          getTimestamp(inventoryMovement);

        const inventoryStatus =
          getStatus(inventoryMovement);

        const inventoryAmount =
          getQuantity(inventoryMovement);

        const nearbyTransactions =
          history.filter((transaction) => {
            const transactionTime =
              getTimestamp(transaction);

            return (
              transactionTime > 0 &&
              Math.abs(
                transactionTime - inventoryTime
              ) <= 60000
            );
          });

        const sameMovement =
          nearbyTransactions.some((transaction) => {
            const amount =
              getQuantity(transaction);

            const transactionFinal =
              getNumber(transaction.FinalQuantity);

            const inventoryFinal =
              getNumber(inventoryMovement.FinalQuantity);

            const sameAmount =
              amount !== null &&
              inventoryAmount !== null &&
              Math.abs(
                amount - inventoryAmount
              ) <= EPSILON;

            const sameFinal =
              transactionFinal !== null &&
              inventoryFinal !== null &&
              Math.abs(
                transactionFinal - inventoryFinal
              ) <= EPSILON;

            return (
              getStatus(transaction) === inventoryStatus &&
              sameAmount &&
              sameFinal
            );
          });

        const sameDayTransactions =
          history.filter((transaction) => {
            const timestamp =
              getTimestamp(transaction);

            return (
              timestamp > 0 &&
              getDateKey(new Date(timestamp)) ===
                getDateKey(new Date(inventoryTime))
            );
          });

        // Add the inventory movement only when no
        // transaction exists for its recorded date.
        // This prevents counting a saved movement twice.

        if (
          !sameMovement &&
          sameDayTransactions.length === 0 &&
          nearbyTransactions.length === 0
        ) {
          history.push(inventoryMovement);

          inventoryMovementAdded = true;
        } else if (
          !sameMovement &&
          inventoryTime >= start &&
          inventoryTime < end
        ) {
          ambiguousFallback = true;
        }
      }
    }

    // ==================================================
    // SORT AVAILABLE HISTORY
    // ==================================================

    const validHistory = history
      .filter(
        (record) => getTimestamp(record) > 0
      )
      .sort(
        (a, b) =>
          getTimestamp(a) -
          getTimestamp(b) ||
          String(a.id).localeCompare(
            String(b.id)
          )
      );

    const dailyTransactions =
      validHistory.filter((record) => {
        const timestamp = getTimestamp(record);

        return (
          timestamp >= start &&
          timestamp < end
        );
      });

    const previousTransaction =
      validHistory
        .filter(
          (record) =>
            getTimestamp(record) < start
        )
        .at(-1);

    const firstTransaction =
      dailyTransactions[0];

    const lastTransaction =
      dailyTransactions.at(-1);

    const currentQuantity =
      product.liveProduct
        ? getNumber(product.Quantity)
        : null;

    const inventoryUpdated =
      product.liveProduct
        ? getTimestamp(product)
        : 0;

    // ==================================================
    // MORNING INVENTORY
    // ==================================================

    let morning = null;

    let estimatedOpening = false;

    if (firstTransaction) {
      morning = getNumber(
        firstTransaction.PreviousQuantity
      );
    }

    if (
      morning === null &&
      previousTransaction
    ) {
      morning = getNumber(
        previousTransaction.FinalQuantity
      );
    }

    // Recover opening balance from the
    // first transaction's recorded movement.

    if (
      morning === null &&
      firstTransaction
    ) {
      const final = getNumber(
        firstTransaction.FinalQuantity
      );

      const movement =
        getMovement(firstTransaction);

      if (
        final !== null &&
        movement !== null
      ) {
        morning = final - movement;
      }
    }

    // ==================================================
    // AUTOMATIC STOCK IN AND USED
    // ==================================================

    let stockIn = 0;
    let used = 0;

    let invalidMovement = false;
    let invalidUsed = false;

    for (const record of dailyTransactions) {
      const status = getStatus(record);

      const quantity =
        getQuantity(record);

      const recordUnit =
        normalizeUnit(record.Unit);

      const productUnit =
        normalizeUnit(product.Unit);

      if (
        recordUnit &&
        productUnit &&
        recordUnit !== productUnit
      ) {
        invalidMovement = true;

        if (
          status === "STOCK OUT" ||
          status === "UNKNOWN"
        ) {
          invalidUsed = true;
        }

        continue;
      }

      if (status === "UNKNOWN") {
        invalidMovement = true;
        invalidUsed = true;

        continue;
      }

      if (status === "NO CHANGE") {
        continue;
      }

      if (quantity === null) {
        invalidMovement = true;

        if (status === "STOCK OUT") {
          invalidUsed = true;
          invalidStockOut++;
        }

        continue;
      }

      // Automatic stock addition.

      if (status === "STOCK IN") {
        stockIn += quantity;
      }

      // Automatic stock deduction.

      if (status === "STOCK OUT") {
        used += quantity;
      }
    }

    const invalidTimestamp =
      history.some(
        (record) => !getTimestamp(record)
      );

    if (invalidTimestamp) {
      invalidMovement = true;
      invalidUsed = true;
    }

    if (ambiguousFallback) {
      invalidMovement = true;
      invalidUsed = true;
    }

    // ==================================================
    // RECOVER OPENING STOCK FOR TODAY
    // ==================================================

    if (
      morning === null &&
      selectedDate === today &&
      currentQuantity !== null &&
      !invalidMovement &&
      !invalidUsed
    ) {
      morning =
        currentQuantity - stockIn + used;

      estimatedOpening = true;
    }

    // ==================================================
    // CALCULATE EVENING STOCK
    // ==================================================

    let evening = null;

    if (
      morning !== null &&
      !invalidMovement
    ) {
      evening =
        morning + stockIn - used;
    }

    // ==================================================
    // VALIDATE TRANSACTION HISTORY
    // ==================================================

    let mismatch = false;
    let running = morning;

    for (const record of dailyTransactions) {
      const movement =
        getMovement(record);

      const previous = getNumber(
        record.PreviousQuantity
      );

      const final = getNumber(
        record.FinalQuantity
      );

      if (
        running === null ||
        movement === null
      ) {
        break;
      }

      if (
        previous !== null &&
        Math.abs(
          previous - running
        ) > EPSILON
      ) {
        mismatch = true;
      }

      running += movement;

      if (
        final !== null &&
        Math.abs(
          final - running
        ) > EPSILON
      ) {
        mismatch = true;
      }

      if (running < -EPSILON) {
        mismatch = true;
      }
    }

    // ==================================================
    // HISTORICAL CLOSING BALANCE
    // ==================================================

    if (
      selectedDate !== today &&
      lastTransaction &&
      !invalidMovement &&
      !mismatch
    ) {
      const recordedClosing = getNumber(
        lastTransaction.FinalQuantity
      );

      if (recordedClosing !== null) {
        evening = recordedClosing;
      }
    }

    if (
      selectedDate === today &&
      currentQuantity !== null &&
      evening !== null &&
      Math.abs(
        evening - currentQuantity
      ) > EPSILON
    ) {
      mismatch = true;
    }

    if (
      invalidMovement ||
      mismatch
    ) {
      evening = null;
    }

    // ==================================================
    // LATEST INVENTORY BALANCE FALLBACK
    // ==================================================

    let latestBalanceFallback = false;

    // Today's balance directly from Inventory.

    if (
      selectedDate === today &&
      currentQuantity !== null
    ) {
      evening = currentQuantity;
    }

    // Historical report fallback when the
    // actual closing balance is unavailable.

    else if (
      evening === null &&
      currentQuantity !== null
    ) {
      evening = currentQuantity;

      latestBalanceFallback = true;
    }

    // ==================================================
    // FINAL VALIDATION
    // ==================================================

    if (
      morning !== null &&
      morning < -EPSILON
    ) {
      morning = null;
    }

    if (
      evening !== null &&
      evening < -EPSILON
    ) {
      evening = null;
    }

    const displayedUsed = invalidUsed
      ? null
      : roundQuantity(used);

    const incomplete =
      invalidMovement ||
      mismatch ||
      estimatedOpening ||
      latestBalanceFallback ||
      inventoryMovementAdded ||
      morning === null ||
      evening === null;

    const notes = [];

    if (invalidUsed) {
      notes.push(
        "Stock Out quantity unavailable."
      );
    }

    if (estimatedOpening) {
      notes.push(
        "Opening balance is estimated."
      );
    }

    if (latestBalanceFallback) {
      const balanceDate =
        inventoryUpdated
          ? getDateKey(
              new Date(inventoryUpdated)
            )
          : "unknown date";

      notes.push(
        `Latest inventory balance as of ${balanceDate}, not verified historical closing stock.`
      );
    }

    if (inventoryMovementAdded) {
      notes.push(
        "Latest inventory movement used as a fallback."
      );
    }

    if (mismatch) {
      notes.push(
        "Recorded balances do not reconcile."
      );
    }

    if (ambiguousFallback) {
      notes.push(
        "Inventory movement could not be matched reliably."
      );
    }

    if (
      incomplete &&
      notes.length === 0
    ) {
      notes.push(
        "Some historical information is unavailable."
      );
    }

    return {
      id: product.id,

      product:
        product.Product || product.id,

      unit:
        product.Unit || "—",

      morning:
        roundQuantity(morning),

      evening:
        roundQuantity(evening),

      used:
        displayedUsed,

      total:
        roundQuantity(evening),

      incomplete,

      latestBalanceFallback,

      estimatedOpening,

      inventoryUpdated,

      note: notes.length
        ? notes.join(" ")
        : "Calculated from recorded inventory movements.",

      hasRelevantHistory:
        Boolean(previousTransaction) ||
        dailyTransactions.length > 0 ||
        invalidTimestamp,

      liveProduct:
        product.liveProduct,
    };
  });

  return {
    rows: rows
      .filter(
        (row) =>
          row.liveProduct ||
          row.hasRelevantHistory
      )
      .sort((a, b) =>
        String(a.product).localeCompare(
          String(b.product)
        )
      ),

    unmatched,

    invalidStockOut,
  };
}

// ======================================================
// TABLE ROW VALUES
// ======================================================

const getRowValues = (row) => [
  row.product,

  row.unit,

  row.morning,

  row.evening,

  row.used,

  row.total,
];

// ======================================================
// MAIN COMPONENT
// ======================================================

export default function DailyStockTable({
  report = false,
}) {
  const dateInputId = useId();

  const [today, setToday] = useState(
    () => getDateKey()
  );

  const [date, setDate] = useState(
    () => getDateKey()
  );

  const [inventory, setInventory] =
    useState(null);

  const [transactions, setTransactions] =
    useState(null);

  const [errors, setErrors] =
    useState({});

  // ====================================================
  // FIREBASE REALTIME CONNECTION
  // ====================================================

  useEffect(() => {
    const timer = setInterval(() => {
      setToday(getDateKey());
    }, 30000);

    const subscribe = (path, setter) =>
      onValue(
        ref(database, path),

        (snapshot) => {
          setter(
            readRecords(snapshot)
          );

          setErrors((previous) => ({
            ...previous,
            [path]: "",
          }));
        },

        (firebaseError) => {
          console.error(
            `${path} loading error:`,
            firebaseError
          );

          setErrors((previous) => ({
            ...previous,

            [path]:
              `Unable to load ${path}. Check Firebase permissions.`,
          }));
        }
      );

    const unsubscribeInventory =
      subscribe(
        "Inventory",
        setInventory
      );

    const unsubscribeTransactions =
      subscribe(
        "Transactions",
        setTransactions
      );

    return () => {
      clearInterval(timer);

      unsubscribeInventory();

      unsubscribeTransactions();
    };
  }, []);

  // ====================================================
  // SELECTED DATE
  // ====================================================

  const selectedDate = date;

  const error = Object.values(errors)
    .filter(Boolean)
    .join(" ");

  const validDate =
    Boolean(selectedDate) &&
    selectedDate <= today &&
    Number.isFinite(
      Date.parse(
        `${selectedDate}T00:00:00+08:00`
      )
    );

  const ready =
    inventory !== null &&
    transactions !== null &&
    !error &&
    validDate;

  const result = useMemo(
    () =>
      ready
        ? buildDailyRows(
            inventory,
            transactions,
            selectedDate,
            today
          )
        : {
            rows: [],
            unmatched: 0,
            invalidStockOut: 0,
          },

    [
      ready,
      inventory,
      transactions,
      selectedDate,
      today,
    ]
  );

  const incompleteCount =
    result.rows.filter(
      (row) => row.incomplete
    ).length;

  const fallbackCount =
    result.rows.filter(
      (row) => row.latestBalanceFallback
    ).length;

  // ====================================================
  // REPORT VALUE DISPLAY
  // ====================================================

  const displayValue = (row, field) => {
    const value = formatNumber(
      row[field]
    );

    if (
      row[field] !== null &&
      (
        (
          field === "morning" &&
          row.estimatedOpening
        ) ||
        (
          (
            field === "evening" ||
            field === "total"
          ) &&
          row.latestBalanceFallback
        )
      )
    ) {
      return `${value}*`;
    }

    return value;
  };

  // ====================================================
  // CSV EXPORT
  // ====================================================

  const exportCSV = () => {
    if (!ready || !result.rows.length) {
      return;
    }

    const csv = [
      ["ZEKIE'S PIZZA"],

      ["DAILY INVENTORY REPORT"],

      ["Date", selectedDate],

      ["Time Zone", "Philippine Time"],

      [
        "Report Status",
        selectedDate === today
          ? "Provisional"
          : "Historical",
      ],

      [
        "Note",
        "* Indicates an estimated opening balance or latest available inventory balance.",
      ],

      [
        "Note",
        "Blank values indicate unavailable quantities.",
      ],

      [],

      HEADINGS,

      ...result.rows.map((row) => {
        const values = getRowValues(row);

        if (
          row.estimatedOpening &&
          row.morning !== null
        ) {
          values[2] = `${row.morning}*`;
        }

        if (row.latestBalanceFallback) {
          values[3] =
            row.evening === null
              ? ""
              : `${row.evening}*`;

          values[5] =
            row.total === null
              ? ""
              : `${row.total}*`;
        }

        return values;
      }),

      [],

      ["Balance validation"],

      ...result.rows
        .filter((row) => row.incomplete)
        .map((row) => [
          row.product,
          row.note,
        ]),

      [
        "Unmatched Transactions",
        result.unmatched,
      ],

      [
        "Unavailable Stock Out Quantities",
        result.invalidStockOut,
      ],
    ]
      .map((row) =>
        row.map(escapeCSV).join(",")
      )
      .join("\r\n");

    const blob = new Blob(
      ["\uFEFF", csv],

      {
        type: "text/csv;charset=utf-8;",
      }
    );

    const url =
      URL.createObjectURL(blob);

    const link =
      document.createElement("a");

    link.href = url;

    link.download =
      `zekies-daily-inventory-${selectedDate}.csv`;

    document.body.appendChild(link);

    link.click();

    document.body.removeChild(link);

    setTimeout(
      () => URL.revokeObjectURL(url),
      1000
    );
  };

  // ====================================================
  // PRINT REPORT
  // ====================================================

  const printReport = () => {
    if (!ready || !result.rows.length) {
      window.alert(
        "No inventory records available."
      );

      return;
    }

    const printWindow = window.open(
      "",
      "_blank",
      "width=1000,height=850"
    );

    if (!printWindow) {
      window.alert(
        "Please allow pop-ups to print."
      );

      return;
    }

    const logoURL = escapeHTML(
      new URL(
        "/zekies-logo.jpg",
        window.location.origin
      ).href
    );

    const tableRows = result.rows
      .map(
        (row) => `
          <tr>

            <td class="product">
              ${escapeHTML(row.product)}
            </td>

            <td>
              ${escapeHTML(row.unit)}
            </td>

            <td>
              ${escapeHTML(
                displayValue(row, "morning")
              )}
            </td>

            <td>
              ${escapeHTML(
                displayValue(row, "evening")
              )}
            </td>

            <td>
              ${escapeHTML(
                displayValue(row, "used")
              )}
            </td>

            <td>
              <strong>
                ${escapeHTML(
                  displayValue(row, "total")
                )}
              </strong>
            </td>

          </tr>
        `
      )
      .join("");

    const validationNotes = result.rows
      .filter((row) => row.incomplete)
      .map(
        (row) => `
          <p>
            <strong>
              ${escapeHTML(row.product)}:
            </strong>

            ${escapeHTML(row.note)}
          </p>
        `
      )
      .join("");

    printWindow.document.open();

    printWindow.document.write(`
      <!DOCTYPE html>

      <html lang="en">

      <head>

        <meta charset="UTF-8" />

        <title>
          Daily Inventory - ${escapeHTML(selectedDate)}
        </title>

        <style>

          @page {
            size: A4 portrait;
            margin: 15mm;
          }

          * {
            box-sizing: border-box;
          }

          body {
            margin: 0;
            padding: 0;
            font-family: Arial, sans-serif;
            background: #fff;
            color: #000;
          }

          .report-header {
            text-align: center;
            margin-bottom: 25px;
          }

          .report-logo {
            width: 70px;
            height: 70px;
            object-fit: contain;
          }

          h1 {
            margin: 8px 0;
            font-size: 23px;
          }

          h2 {
            margin: 8px 0;
            font-size: 17px;
          }

          p {
            margin: 6px 0;
            font-size: 12px;
          }

          .report-info {
            display: flex;
            justify-content: space-between;
            gap: 10px;
            margin: 20px 0 15px;
            font-size: 12px;
          }

          table {
            width: 100%;
            border-collapse: collapse;
            font-size: 12px;
          }

          thead {
            display: table-header-group;
          }

          th,
          td {
            border: 1px solid #000;
            padding: 10px 7px;
            text-align: center;
          }

          th {
            background: #eee;
            font-weight: bold;
            text-transform: uppercase;
          }

          .product {
            text-align: left;
            font-weight: 600;
          }

          tr {
            break-inside: avoid;
            page-break-inside: avoid;
          }

          .report-note {
            margin-top: 15px;
            font-size: 10px;
            line-height: 1.5;
          }

          .report-note p {
            font-size: 10px;
          }

          .signatures {
            display: flex;
            justify-content: space-between;
            gap: 40px;
            margin-top: 60px;
            break-inside: avoid;
          }

          .signature {
            width: 40%;
            text-align: center;
          }

          .signature-line {
            border-top: 1px solid #000;
            padding-top: 8px;
            font-size: 12px;
          }

        </style>

      </head>

      <body>

        <header class="report-header">

          <img
            src="${logoURL}"
            class="report-logo"
            alt="Zekie's Pizza Logo"
          />

          <h1>ZEKIE'S PIZZA</h1>

          <p>Villanueva, Misamis Oriental</p>

          <h2>DAILY INVENTORY REPORT</h2>

        </header>

        <div class="report-info">

          <span>

            <strong>Date:</strong>

            ${escapeHTML(
              formatReportDate(selectedDate)
            )}

          </span>

          <span>

            <strong>Products:</strong>

            ${result.rows.length}

          </span>

        </div>

        <table>

          <thead>

            <tr>
              <th>Items</th>
              <th>Unit</th>
              <th>Morning</th>
              <th>Evening</th>
              <th>Used</th>
              <th>Total</th>
            </tr>

          </thead>

          <tbody>

            ${tableRows}

          </tbody>

        </table>

        <div class="report-note">

          <p>
            Used represents recorded Stock Out.
            Stock In is automatically included
            in the remaining inventory.
          </p>

          <p>
            * Indicates an estimated opening balance
            or latest available inventory balance.
          </p>

          <p>
            A dash indicates unavailable information.
          </p>

          ${
            selectedDate === today
              ? `<p>
                   Today's closing balance is provisional.
                 </p>`
              : ""
          }

          ${
            result.unmatched > 0
              ? `<p>
                   ${result.unmatched}
                   transaction(s) could not be matched reliably.
                 </p>`
              : ""
          }

          ${validationNotes}

        </div>

        <section class="signatures">

          <div class="signature">

            <div class="signature-line">
              <strong>Prepared by</strong>
            </div>

            <p>Inventory Staff</p>

          </div>

          <div class="signature">

            <div class="signature-line">
              <strong>Checked by</strong>
            </div>

            <p>Owner / Administrator</p>

          </div>

        </section>

      </body>

      </html>
    `);

    printWindow.document.close();

    const openPrintDialog = async () => {
      const images = Array.from(
        printWindow.document.images
      );

      await Promise.race([
        Promise.all(
          images.map((image) =>
            image.decode
              ? image.decode().catch(() => {})
              : Promise.resolve()
          )
        ),

        new Promise((resolve) =>
          setTimeout(resolve, 2000)
        ),
      ]);

      if (!printWindow.closed) {
        printWindow.focus();

        printWindow.print();
      }
    };

    void openPrintDialog();
  };

  // ====================================================
  // MAIN USER INTERFACE
  // ====================================================

  return (
    <section className="daily-stock-card">

      {/* HEADER */}

      <div className="daily-stock-header">

        <div className="daily-stock-heading">

          <span className="daily-stock-eyebrow">
            DAILY INVENTORY MANAGEMENT
          </span>

          <h3>
            {report
              ? "Daily Inventory Report"
              : "Daily Stock Inventory"}
          </h3>

          <p>
            Monitor morning, evening, used,
            and remaining inventory quantities.
          </p>

        </div>

      </div>

      {/* DATE AND ACTION BUTTONS */}

      <div className="daily-stock-toolbar">

        <div className="daily-date-control">

          <label htmlFor={dateInputId}>

            Inventory Date

          </label>

          <div className="daily-date-input">

            <CalendarDays size={17} />

            <input
              id={dateInputId}
              type="date"
              value={date}
              max={today}
              onChange={(event) =>
                setDate(event.target.value)
              }
            />

          </div>

        </div>

        <div className="daily-stock-actions">

          <button
            type="button"
            className="daily-today-button"
            onClick={() => setDate(today)}
          >

            <RefreshCw size={15} />

            Today

          </button>

          <button
            type="button"
            className="daily-print-button"
            onClick={printReport}
            disabled={
              !ready || !result.rows.length
            }
          >

            <Printer size={17} />

            Print Report

          </button>

          <button
            type="button"
            className="daily-export-button"
            onClick={exportCSV}
            disabled={
              !ready || !result.rows.length
            }
          >

            <Download size={17} />

            Export CSV

          </button>

        </div>

      </div>

      {/* SELECTED DATE */}

      <div className="daily-selected-date">

        <CalendarDays size={17} />

        <strong>

          {formatReportDate(selectedDate)}

        </strong>

        <span>

          Philippine Time

        </span>

      </div>

      {/* ERROR STATE */}

      {error ? (

        <div
          className="daily-stock-error"
          role="alert"
        >

          <AlertCircle size={19} />

          <span>{error}</span>

        </div>

      ) : !ready ? (

        /* LOADING STATE */

        <div className="daily-stock-empty">

          {validDate ? (

            <RefreshCw
              size={24}
              className="daily-stock-spinner"
            />

          ) : (

            <AlertCircle size={24} />

          )}

          <strong>

            {!validDate
              ? "Please select a valid date."
              : "Loading daily inventory..."}

          </strong>

        </div>

      ) : (

        <>

          {/* FALLBACK BALANCE NOTICE */}

          {fallbackCount > 0 && (

            <div
              className="daily-stock-warning"
              role="status"
            >

              <AlertCircle size={18} />

              <span>

                {fallbackCount}
                {" "}product(s) display the
                latest available inventory balance
                instead of a verified historical balance.

              </span>

            </div>

          )}

          {/* UNAVAILABLE STOCK OUT */}

          {result.invalidStockOut > 0 && (

            <div
              className="daily-stock-warning"
              role="status"
            >

              <AlertCircle size={18} />

              <span>

                {result.invalidStockOut}
                {" "}Stock Out record(s) have
                unavailable movement quantities.

              </span>

            </div>

          )}

          {/* UNMATCHED TRANSACTIONS */}

          {result.unmatched > 0 && (

            <div
              className="daily-stock-warning"
              role="status"
            >

              <AlertCircle size={18} />

              <span>

                {result.unmatched}
                {" "}transaction(s) could not
                be matched reliably.

              </span>

            </div>

          )}

          {/* DAILY INVENTORY TABLE */}

          <div className="daily-stock-scroll">

            <table className="daily-stock-table">

              <thead>

                <tr>

                  {HEADINGS.map((heading) => (

                    <th key={heading}>

                      {heading}

                    </th>

                  ))}

                </tr>

              </thead>

              <tbody>

                {result.rows.length === 0 ? (

                  <tr>

                    <td colSpan="6">

                      <div className="daily-stock-empty">

                        <Package size={26} />

                        <strong>

                          No inventory records available

                        </strong>

                      </div>

                    </td>

                  </tr>

                ) : (

                  result.rows.map((row) => (

                    <tr key={row.id}>

                      {/* ITEM NAME */}

                      <td className="daily-product">

                        <strong>

                          {row.product}

                        </strong>

                      </td>

                      {/* UNIT */}

                      <td>

                        <span className="daily-unit">

                          {row.unit}

                        </span>

                      </td>

                      {/* MORNING */}

                      <td
                        className="daily-morning"
                        title={row.note}
                      >

                        {displayValue(row, "morning")}

                      </td>

                      {/* EVENING */}

                      <td
                        className="daily-evening"
                        title={row.note}
                      >

                        {displayValue(row, "evening")}

                      </td>

                      {/* USED */}

                      <td
                        className="daily-used"
                        title={row.note}
                      >

                        {displayValue(row, "used")}

                      </td>

                      {/* TOTAL */}

                      <td
                        className="daily-total"
                        title={row.note}
                      >

                        {displayValue(row, "total")}

                      </td>

                    </tr>

                  ))

                )}

              </tbody>

            </table>

          </div>

          {/* FOOTER */}

          <footer className="daily-stock-footer">

            <span>

              Showing{" "}

              <strong>

                {result.rows.length}

              </strong>

              {" "}products

            </span>

            <span>

              {selectedDate === today
                ? "Live inventory"
                : "Historical inventory report"}

            </span>

          </footer>

          {incompleteCount > 0 && (

            <p className="daily-stock-disclaimer">

              * Estimated opening balance or latest
              available inventory balance.

              {" "}A dash means unavailable information.

              {" "}Hover over a quantity to view
              its calculation details.

            </p>

          )}

        </>

      )}

    </section>
  );
}
