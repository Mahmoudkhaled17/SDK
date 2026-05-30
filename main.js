
const esriConfig = await $arcgis.import("@arcgis/core/config.js");
const FeatureLayer = await $arcgis.import("@arcgis/core/layers/FeatureLayer.js");
const GraphicsLayer = await $arcgis.import("@arcgis/core/layers/GraphicsLayer.js");
const Graphic = await $arcgis.import("@arcgis/core/Graphic.js");
const ClassBreaksRenderer = await $arcgis.import("@arcgis/core/renderers/ClassBreaksRenderer.js");
const UniqueValueRenderer = await $arcgis.import("@arcgis/core/renderers/UniqueValueRenderer.js");
const FeatureFilter = await $arcgis.import("@arcgis/core/layers/support/FeatureFilter.js");
const reactiveUtils = await $arcgis.import("@arcgis/core/core/reactiveUtils.js");
const IdentityManager = await $arcgis.import("@arcgis/core/identity/IdentityManager.js");

import { API_KEY, GOV_URL, ISSUES_URL } from "./config.js";

IdentityManager.registerToken({
    server: "https://services3.arcgis.com",
    token: API_KEY
});

esriConfig.apiKey = API_KEY;

const output = document.getElementById("output");
const statusNotice = document.getElementById("statusNotice");
const incidentTypeSelect = document.getElementById("incidentType");
const descriptionInput = document.getElementById("incidentDescription");
const startReportingBtn = document.getElementById("startReportingBtn");
const issueFilter = document.getElementById("issueFilter");
const totalIssuesCount = document.getElementById("totalIssuesCount");
const visibleIssuesCount = document.getElementById("visibleIssuesCount");

let reportingMode = false;


const viewElement = document.querySelector("arcgis-map");
await viewElement.componentOnReady();
const map = viewElement.map;
const mapView = viewElement.view;

const govRenderer = new ClassBreaksRenderer({
    field: "Area_KM2", 
    classBreakInfos: [
        {
            minValue: 0,
            maxValue: 15000,
            symbol: { type: "simple-fill", color: "#9ebcda", outline: { color: "#ffffff", width: 1 } },
            label: "محافظات ذات مساحة صغيرة"
        },
        {
            minValue: 15001,
            maxValue: 40000,
            symbol: { type: "simple-fill", color: "#8c96c6", outline: { color: "#ffffff", width: 1 } },
            label: "محافظات ذات مساحة متوسطة"
        },
        {
            minValue: 40001,
            maxValue: 300000,
            symbol: { type: "simple-fill", color: "#810f7c", outline: { color: "#ffffff", width: 1 } },
            label: "محافظات ذات مساحة شاسعة"
        }
    ]
});

const governoratesLayer = new FeatureLayer({
    url: GOV_URL,
    title: "Egypt Governorates",
    outFields: ["*"],
    renderer: govRenderer,
    popupTemplate: {
        title: "{name_ar} ({name_en})", 
        content: `
            <div style="font-size: 13px; line-height: 1.6;">
                <b>اسم المحافظة:</b> {name_ar}<br>
                <b>المساحة الكلية:</b> {Area_KM2} كم²
            </div>
        `
    }
});


const issuesRenderer = new UniqueValueRenderer({
    field: "issuetype", 
    defaultSymbol: { 
        type: "simple-marker", 
        color: "#E63946",
        size: 14, 
        outline: { color: "white", width: 2 } 
    },
    uniqueValueInfos: [
        {
            value: "personal", 
            symbol: { type: "simple-marker", color: "#457B9D", size: 12, outline: { color: "white", width: 1.5 } },
            label: "Personal Issue"
        },
        {
            value: "dangrous", 
            symbol: { type: "simple-marker", color: "#E63946", size: 12, outline: { color: "white", width: 1.5 } },
            label: "Dangerous Issue"
        }
    ]
});

const operationalIssuesLayer = new FeatureLayer({
    url: ISSUES_URL,
    title: "Reported Incidents",
    outFields: ["*"],
    renderer: issuesRenderer,
    popupTemplate: {
        title: "بيانات البلاغ التشغيلي",
        content: "{*}" 
    }
});

const tempIncidentsLayer = new GraphicsLayer({ title: "Draft Markers", listMode: "hide" });
map.addMany([governoratesLayer, operationalIssuesLayer, tempIncidentsLayer]);

// انتظار استعداد الـ View والطبقة معاً لتنفيذ الزووم التلقائي دون أخطاء
Promise.all([governoratesLayer.when(), mapView.when()]).then(() => {
    if (governoratesLayer.fullExtent) {
        mapView.goTo(governoratesLayer.fullExtent).catch((e) => console.log("Zoom error:", e));
    }
}).catch((err) => {
    console.error("Delayed layer rendering initialization:", err);
});


const searchWidget = document.getElementById("searchWidget");
await searchWidget.componentOnReady();
searchWidget.sources = [{
    layer: governoratesLayer,
    searchFields: ["name_ar", "name_en"], 
    displayField: "name_ar",
    exactMatch: false,
    outFields: ["*"],
    name: "مؤشر بحث المحافظات",
    placeholder: "ابحث باسم المحافظة (شمال سيناء، القاهرة...)"
}];


mapView.on("click", (event) => {
    if (!reportingMode) return;

    tempIncidentsLayer.removeAll(); 

    const issueType = incidentTypeSelect.value;
    const description = descriptionInput.value.trim() || "لا يوجد وصف مدخل من قبل المستخدم.";
    const color = issueType === "personal" ? "#457B9D" : "#E63946";

    const incidentGraphic = new Graphic({
        geometry: event.mapPoint,
        symbol: {
            type: "simple-marker",
            color: color,
            size: 14,
            outline: { color: "white", width: 2 }
        },
        attributes: {
            "issuetype": issueType,     
            "description": description, 
            "reportedat": new Date().getTime() 
        }
    });

    tempIncidentsLayer.add(incidentGraphic);
    statusNotice.kind = "brand";
    output.innerHTML = `تم تحديد موضع البلاغ المبدئي بنجاح، اضغط <b>'حفظ البلاغ'</b> لرفعه لقاعدة البيانات الحية.`;
});

startReportingBtn.addEventListener("click", async () => {
    if (reportingMode && tempIncidentsLayer.graphics.length > 0) {
        statusNotice.kind = "info";
        output.innerHTML = "جاري ترحيل حزمة البيانات البرمجية إلى الـ FeatureServer...";
        
        try {
            const featuresToSave = tempIncidentsLayer.graphics.toArray();
            const result = await operationalIssuesLayer.applyEdits({
                addFeatures: featuresToSave
            });

            if (result.addFeatureResults.length > 0 && !result.addFeatureResults[0].error) {
                tempIncidentsLayer.removeAll();
                descriptionInput.value = "";
                statusNotice.kind = "success";
                output.innerHTML = "تم بنجاح رفع البلاغ وحفظه داخل خادم الخريطة التشغيلية!";
                updateDashboardCounts();
            } else {
                const errorLog = result.addFeatureResults[0].error;
                statusNotice.kind = "negative";
                output.innerHTML = `خطأ أثناء الحفظ داخل السيرفر: ${errorLog.message}`;
            }
        } catch (error) {
            console.error("ApplyEdits Error Log:", error);
            statusNotice.kind = "negative";
            output.innerHTML = "خطأ في الشبكة، تأكد من تفعيل خيار (Enable Editing) من صفحة إعدادات الطبقة في ArcGIS Online.";
        }
    }

    reportingMode = !reportingMode;
    startReportingBtn.innerText = reportingMode ? "حفظ البلاغ الحالي" : "بدء نمط إرسال بلاغ";
    startReportingBtn.appearance = reportingMode ? "solid" : "outline";
    startReportingBtn.kind = reportingMode ? "danger" : "brand";
    
    if (reportingMode) {
        statusNotice.kind = "warning";
        output.innerHTML = "<b>وضع البلاغات فعال الآن:</b> انقر مباشرة فوق أي نقطة على سطح الخريطة لتسجيل الإحداثي الجغرافي.";
    }
});

// ---------------------------------------------------------
// فلترة وتصفية البلاغات (Client-Side Filtering)
// ---------------------------------------------------------
let issuesLayerView;
mapView.whenLayerView(operationalIssuesLayer).then((layerView) => {
    issuesLayerView = layerView;
}).catch((err) => console.log("LayerView integration delayed:", err));

issueFilter.addEventListener("calciteSelectChange", (event) => {
    const selectedType = event.target.value;
    if (!issuesLayerView) return;
    
    // الفلترة تدعم الحالتين للحقل تلافياً للتعارض
    const whereClause = selectedType === "All" ? "1=1" : `issuetype = '${selectedType}' OR IssueType = '${selectedType}'`;
    issuesLayerView.filter = new FeatureFilter({
        where: whereClause
    });
});

// ---------------------------------------------------------
// حساب عدادات المراقبة الإحصائية للـ Dashboard الديناميكي
// ---------------------------------------------------------
async function updateDashboardCounts() {
    if (operationalIssuesLayer.loadStatus === "failed") return;

    try {
        const totalQuery = operationalIssuesLayer.createQuery();
        totalQuery.where = "1=1";
        const totalCount = await operationalIssuesLayer.queryFeatureCount(totalQuery);
        totalIssuesCount.innerHTML = totalCount;

        const extentQuery = operationalIssuesLayer.createQuery();
        extentQuery.geometry = mapView.extent;
        extentQuery.spatialRelationship = "intersects";
        const extentCount = await operationalIssuesLayer.queryFeatureCount(extentQuery);
        visibleIssuesCount.innerHTML = extentCount;
    } catch (err) {
        console.warn("Telemetry statistics loading delayed.", err);
    }
}

reactiveUtils.watch(
    () => mapView.stationary,
    async (isStationary) => {
        if (isStationary) {
            updateDashboardCounts();
        }
    }
);