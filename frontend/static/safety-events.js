let events = [];


let lookups = {

    drivers:{},
    vehicles:{},
    depots:{},
    eventTypes:{},
    severities:{}

};



let driverSearch = "";
let vehicleSearch = "";

let depotFilter = "";
let typeFilter = "";
let severityFilter = "";





async function load(){


    if(!API.requireAuth())
        return;



    await SiteHeader.mount({
        active:"safety-events"
    });



    try{


        await loadLookups();


        events = await API.get(
            "/api/safety-events"
        );


        wireToolbar();


        render();



    }
    catch(err){


        document.getElementById("rows").innerHTML =

        `
        <tr>
            <td colspan="7">
                Cannot load safety events:
                ${UI.escapeHtml(err.message)}
            </td>
        </tr>
        `;


    }


}









async function loadLookups(){



const [

drivers,
vehicles,
depots,
eventTypes,
severityLevels

]=await Promise.all([


API.get("/api/drivers"),

API.get("/api/vehicles"),

API.get("/api/depots"),

API.get("/api/event-types"),

API.get("/api/severity-levels")


]);





drivers.forEach(d=>{

    lookups.drivers[d.DriverId]
    =
    d.FullName;

});





vehicles.forEach(v=>{

    lookups.vehicles[v.VehicleId]
    =
    v.RegistrationNumber;

});





depots.forEach(d=>{

    lookups.depots[d.DepotId]
    =
    d.DepotName;

});





eventTypes.forEach(e=>{

    lookups.eventTypes[e.EventTypeId]
    =
    e.EventTypeName;

});





severityLevels.forEach(s=>{

    lookups.severities[s.SeverityId]
    =
    s.SeverityName;

});


}









function severityClass(level){


    if(!level)
        return "";


    return "severity-" + 
    level.toLowerCase();


}









function render(){



const filtered = events.filter(e=>{



    if(
        driverSearch &&
        !(lookups.drivers[e.DriverId] || "")
        .toLowerCase()
        .includes(driverSearch)
    )

        return false;




    if(
        vehicleSearch &&
        !(lookups.vehicles[e.VehicleId] || "")
        .toLowerCase()
        .includes(vehicleSearch)
    )

        return false;




    if(
        depotFilter &&
        String(e.DepotId)!==depotFilter
    )

        return false;




    if(
        typeFilter &&
        String(e.EventTypeId)!==typeFilter
    )

        return false;




    if(
        severityFilter &&
        String(e.SeverityId)!==severityFilter
    )

        return false;



    return true;


});






let critical = filtered.filter(e=>

    lookups.severities[e.SeverityId]
    ==="Critical"

).length;







let subtitle =
document.getElementById("subtitle");



if(subtitle){


subtitle.textContent =

`Global safety · ${filtered.length} events this week · ${critical} critical`;


}









document.getElementById("rows").innerHTML =



filtered.length ?


filtered.map(e=>`


<tr>


<td>
${UI.escapeHtml(
lookups.drivers[e.DriverId] || "-"
)}
</td>



<td>
${UI.escapeHtml(
lookups.vehicles[e.VehicleId] || "-"
)}
</td>



<td>
${UI.escapeHtml(
lookups.depots[e.DepotId] || "-"
)}
</td>



<td>
${UI.escapeHtml(
lookups.eventTypes[e.EventTypeId] || "-"
)}
</td>



<td>

<span class="severity-badge 
${severityClass(
lookups.severities[e.SeverityId]
)}">

${UI.escapeHtml(
lookups.severities[e.SeverityId] || "-"
)}

</span>

</td>




<td>

${UI.escapeHtml(
e.EventTimestamp || "-"
)}

</td>



<td>

${UI.escapeHtml(
e.Odometer || "-"
)}

</td>


</tr>


`).join("")



:



`
<tr>
<td colspan="7">
No safety events found.
</td>
</tr>
`;



}









function wireToolbar(){



// Driver search

const driver =
document.getElementById("search");


if(driver){

driver.addEventListener(
"input",
e=>{

driverSearch =
e.target.value.toLowerCase();

render();

});

}






// Vehicle search

const vehicle =
document.getElementById("vehicle-search");


if(vehicle){

vehicle.addEventListener(
"input",
e=>{

vehicleSearch =
e.target.value.toLowerCase();

render();

});

}







// Depot button

const depot =
document.getElementById("depot-filter");


if(depot){

depot.addEventListener(
"click",
()=>{


let id = prompt(
"Enter Depot ID"
);


if(id){

depotFilter=id;

render();

}


});

}








// Event type button

const type =
document.getElementById("type-filter");


if(type){

type.addEventListener(
"click",
()=>{


let id = prompt(
"Enter Event Type ID"
);


if(id){

typeFilter=id;

render();

}


});

}








// Severity button

const severity =
document.getElementById("severity-filter");


if(severity){

severity.addEventListener(
"click",
()=>{


let id = prompt(
"Enter Severity ID"
);


if(id){

severityFilter=id;

render();

}


});

}


}







load();