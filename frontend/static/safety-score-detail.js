let scores = [];

let details = [];

let driverLookup = {};

let severityMap = {};

let ruleMap = {};

let scoreId = null;



async function load(){


    if(!API.requireAuth())
        return;



    await SiteHeader.mount({

        active:"safety-scores"

    });



    scoreId =

    new URLSearchParams(
        window.location.search
    ).get("id");



    try{


        const [

            allScores,

            allDetails,

            drivers,

            severities,

            rules


        ] = await Promise.all([


            API.get(
                "/api/driver-safety-scores"
            ),


            API.get(
                "/api/driver-safety-score-details"
            ),


            API.get(
                "/api/drivers"
            ),


            API.get(
                "/api/severity-levels"
            ),


            API.get(
                "/api/safety-event-penalty-rules"
            )


        ]);




        scores = allScores;

        details = allDetails;



        drivers.forEach(d=>{


            driverLookup[d.DriverId] = {


                name:
                d.FullName || "-",


                DepotId:
                d.DepotId,


                DepotName:
                d.DepotName || "-"


            };


        });





        severities.forEach(s=>{


            severityMap[s.SeverityId] =
            s.SeverityName;


        });





        rules.forEach(r=>{


            ruleMap[r.RuleId] =
            r.RuleName;


        });





        const score = scores.find(

            s =>
            String(s.ScoreId)
            ===
            String(scoreId)

        );



        if(!score)

            throw new Error(
                "Score not found"
            );



        render(score);



    }


    catch(err){


        console.error(err);



        document.getElementById(
            "penalties"
        ).innerHTML =


        `
        <p>
        Cannot load data:
        ${UI.escapeHtml(err.message)}
        </p>
        `;


    }



}








function render(score){



    document.getElementById(
        "driver-info"
    ).textContent =


    `${driverLookup[score.DriverId]?.name || "-"} · DRV${score.DriverId}`;





    document.getElementById(
        "current-score"
    ).textContent =

    score.Score;





    renderDepotAverage(score);



    renderTrend(
        score.DriverId
    );



    renderPenalty(
        score.ScoreId
    );



}









function renderDepotAverage(score){



    const currentDriver =

    driverLookup[score.DriverId];





    if(!currentDriver?.DepotId){


        document.getElementById(
            "depot-average"
        ).textContent = "-";


        return;

    }





    const depotScores = scores.filter(s=>{


        const driver =
        driverLookup[s.DriverId];



        return (

            driver &&

            driver.DepotId ===
            currentDriver.DepotId

        );


    });





    if(depotScores.length===0){


        document.getElementById(
            "depot-average"
        ).textContent="-";


        return;

    }





    const average = Math.round(

        depotScores.reduce(

            (sum,s)=>
            sum + s.Score,

            0

        )
        /
        depotScores.length

    );





    document.getElementById(
        "depot-average"
    ).textContent = average;



}









function renderTrend(driverId){



    const data = scores

    .filter(
        s =>
        s.DriverId === driverId
    )


    .sort(

        (a,b)=>
        a.ScoreMonth -
        b.ScoreMonth

    )


    .slice(-4);





    const months = [

        "Jan",
        "Feb",
        "Mar",
        "Apr",
        "May",
        "Jun",
        "Jul",
        "Aug",
        "Sep",
        "Oct",
        "Nov",
        "Dec"

    ];





    document.getElementById(
        "trend-bars"
    ).innerHTML =



    data.map(s=>{


        return `


        <div class="trend-item">


            <div

            class="bar"

            style="
            height:${s.Score * 2}px
            "

            ></div>



            <p>

            ${months[s.ScoreMonth-1]}

            </p>


        </div>



        `;


    }).join("");



}









function renderPenalty(id){



    let total = 100;



    let html =



    `

    <div class="penalty-row">

        <span>
        Starting score
        </span>


        <span>
        100
        </span>


    </div>

    `;





    details

    .filter(
        d =>
        d.ScoreId === id
    )


    .forEach(d=>{



        const deduction =

        (d.BasePointsDeducted || 0)

        +

        (d.AdditionalPointsDeducted || 0);





        total -= deduction;





        html +=



        `

        <div class="penalty-row">


            <span>


            ${ruleMap[d.RuleId] || "Unknown"}

            ,

            ${severityMap[d.SeverityId] || ""}


            </span>



            <span class="penalty-value">


            -${deduction}


            </span>


        </div>


        `;



    });






    html +=


    `

    <div class="penalty-row final-score">


        <span>

        Final score

        </span>


        <span>

        ${total}

        </span>


    </div>


    `;






    document.getElementById(
        "penalties"
    ).innerHTML = html;



}







load();